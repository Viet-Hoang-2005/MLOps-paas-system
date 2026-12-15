"""Prepare paired scenario bundles before handing replay labels to the Evaluator."""

import json

import numpy as np
import pandas as pd

from models.dataset_snapshot import ROLES, sha256, snapshot_manifest, verify_payload
from replay.ct_core import fit_atc, stable_hash
from replay.pilot_champion import score_champion
from replay.pilot_data import (
    BENCHMARK_FILES,
    PILOT_FILES,
    check_ids,
    json_digest,
    read_csv,
    verify_bundle,
    write_json,
)
from replay.rq1.contracts import (
    assert_separate,
    design_and_lock,
    feedback_tick,
    publish,
    timestamp,
    variants,
)
from replay.rq1.drift import run_drift
from replay.rq1.quality import quality


class ScenarioBlocked(ValueError):
    """The scenario cannot be used with the selected data and locked design."""


def align_bundle(path, manifest, scope):
    features = read_csv(path / "replay_features.csv")
    metadata = read_csv(path / "replay.metadata.csv")
    labels = read_csv(path / "replay_labels.csv")
    members = manifest["split"][scope]
    expected = set(metadata["sample_id"])
    for frame in (features, metadata, labels):
        check_ids(frame, expected)
    if (
        len(expected) != members["rows"]
        or json_digest(sorted(expected)) != members["membership_sha256"]
    ):
        raise ValueError("Replay membership differs from the Pilot lock.")
    return (
        metadata.assign(order=metadata["order"].astype(int))
        .sort_values("order")
        .merge(
            features,
            on="sample_id",
            validate="one_to_one",
        )
        .merge(labels, on="sample_id", validate="one_to_one")
    )


def verify_champion(manifest, champion, locked):
    baf = manifest["model"] == "baf-mlp"
    artifacts = {
        "model_sha256": "model.pt" if baf else "model.joblib",
        "calibration_sha256": "calibration.json",
        "input_schema_sha256": "input_schema.json",
        "label_mapping_sha256": "label_mapping.json",
        "feature_schema_sha256": "feature_schema.json",
        "training_config_sha256": "config.json",
    }
    if baf:
        artifacts["transformer_sha256"] = "preprocessor.skops"
    if any(
        sha256(champion / name) != locked["champion"][key]
        for key, name in artifacts.items()
    ):
        raise ValueError("Champion artifact bytes differ from the approved lock.")


def read_base(pilot, benchmark, champion, scope, locked):
    manifest = verify_bundle(pilot, "pilot", PILOT_FILES)
    if (
        sha256(pilot / "manifest.json") != locked["pilot_manifest_sha256"]
        or manifest["snapshot_id"] != locked["snapshot_id"]
        or manifest["split"] != locked["split"]
    ):
        raise ValueError("Pilot manifest differs from the approved lock.")
    path, membership = pilot, manifest
    if scope == "benchmark":
        path = benchmark
        membership = verify_bundle(path, "benchmark", BENCHMARK_FILES)
        for key in ("snapshot_id", "split", "model", "design_sha256"):
            if membership[key] != manifest[key]:
                raise ValueError("Benchmark and Pilot bundles have different lineage.")
        base = align_bundle(path, membership, scope)
        pilot_base = align_bundle(pilot, manifest, "pilot")
        if set(base["sample_id"]) & set(pilot_base["sample_id"]):
            raise ValueError("Pilot and benchmark replay samples overlap.")
        if manifest["model"] == "diabetes-logreg" and set(base["patient_nbr"]) & set(
            pilot_base["patient_nbr"]
        ):
            raise ValueError("Pilot and benchmark patient groups overlap.")
    else:
        base = align_bundle(path, membership, scope)
    schema = json.loads((pilot / "feature_schema.json").read_bytes())
    if manifest["model"] == "diabetes-logreg" and base["patient_nbr"].eq("").any():
        raise ValueError("Missing replay patient group.")
    frames = {
        "base": base,
        "reference": read_csv(pilot / "reference.csv"),
        "calibration": read_csv(pilot / "calibration.csv"),
    }
    verify_champion(manifest, champion, locked)
    scores, mapping, identity = score_champion(
        manifest["model"], champion, manifest, frames
    )
    if identity != locked["champion"]:
        raise ValueError("Champion differs from the approved lock.")
    for name, frame in frames.items():
        frame["probability"] = scores[name]
        frame["label"] = frame["Label"].map({mapping["0"]: 0, mapping["1"]: 1})
        if frame["label"].isna().any():
            raise ValueError("Unknown label in sealed input.")
    threshold = identity["decision_threshold"]
    calibration = list(
        zip(scores["calibration"], frames["calibration"]["label"], strict=True)
    )
    reference = frames["reference"]
    reference["prediction"] = np.where(
        reference["probability"] >= threshold, mapping["1"], mapping["0"]
    )
    statistics = {
        "rows": len(reference),
        "errors": int(((scores["reference"] >= threshold) != reference["label"]).sum()),
        "atc_threshold": fit_atc(calibration, threshold),
    }
    return manifest, schema, base, reference, mapping, statistics


def feature_fingerprints(frame, schema):
    normalized = pd.DataFrame(index=frame.index)
    for name in schema["numeric_features"]:
        normalized[name] = (
            pd.to_numeric(frame[name], errors="raise").astype(float) + 0.0
        )
    for name in schema["categorical_features"]:
        text = frame[name].astype("string").str.strip()
        normalized[name] = text.mask(
            text.str.lower().isin(("", "nan", "none", "null"))
        ).fillna("")
    return pd.util.hash_pandas_object(
        normalized[schema["feature_order"]], index=False
    ).to_numpy()


class VariantSource:
    def __init__(self, directory, snapshot, context):
        self.directory = directory
        self.snapshot = snapshot
        self.context = context
        self.cache = {}
        self.base_fingerprints = None

    def load(self, name):
        if name not in self.cache:
            try:
                self.cache[name] = self.read(name)
            except ScenarioBlocked as exc:
                self.cache[name] = exc
        result = self.cache[name]
        if isinstance(result, ScenarioBlocked):
            raise result
        return result

    def read(self, name):
        if self.directory is None or self.snapshot is None:
            raise ScenarioBlocked(
                "Variant requires the original CSV and the sealed Base snapshot."
            )
        path = self.directory / f"Variant {name.removeprefix('variant-')}.csv"
        if not path.is_file():
            raise ScenarioBlocked(f"Missing {path.name}.")
        context = self.context
        schema = context["schema"]
        columns = schema["feature_order"]
        snapshot = snapshot_manifest(self.snapshot)
        if self.snapshot.name != context["policy"]["snapshot_id"]:
            raise ValueError(
                "Variant isolation requires the Base snapshot pinned in the Pilot lock."
            )
        if self.base_fingerprints is None:
            files = [f"{role}.csv" for role in ROLES if role != "replay"] + [
                "replay_features.csv"
            ]
            self.base_fingerprints = set()
            for name_in_snapshot in files:
                for chunk in pd.read_csv(
                    verify_payload(self.snapshot, snapshot, name_in_snapshot),
                    usecols=columns,
                    dtype=str,
                    keep_default_na=False,
                    chunksize=50000,
                ):
                    self.base_fingerprints.update(feature_fingerprints(chunk, schema))
        digest = sha256(path)
        try:
            data = pd.read_csv(
                path,
                usecols=[*columns, "fraud_bool", "month"],
                dtype=str,
                keep_default_na=False,
            )
            data = data.loc[data["month"].isin(["6", "7"])].copy()
            if not data["fraud_bool"].isin(["0", "1"]).all():
                raise ValueError("Variant labels must be binary.")
            data["fingerprint"] = feature_fingerprints(data, schema)
        except ValueError as exc:
            raise ScenarioBlocked(
                f"{path.name} failed schema or label validation: {exc}"
            ) from exc
        data = data.loc[
            ~data["fingerprint"].isin(self.base_fingerprints)
        ].drop_duplicates("fingerprint")
        data["sample_id"] = "baf-variant:" + digest + ":" + data.index.astype(str)
        selected = data["fingerprint"].map(
            lambda key: (
                stable_hash(context["split_seed"], "variant-split", str(key)) % 100
                < context["pilot_percent"]
            )
        )
        data = data.loc[selected.eq(context["scope"] == "pilot")].copy()
        if data.empty:
            raise ScenarioBlocked(
                f"{path.name} has no isolated samples for this split."
            )
        scores, _, _ = score_champion(
            "baf-mlp", context["champion"], context["pilot_manifest"], {name: data}
        )
        data["probability"] = scores[name]
        data["label"] = data["fraud_bool"].astype(int)
        return data, digest


def prioritize(frame, matches, seed, proportion):
    preferred = matches & frame["sample_id"].map(
        lambda key: stable_hash(seed, "shift", key) % 100 < proportion
    )
    return pd.concat([frame.loc[preferred], frame.loc[~preferred]])


def baf_variant(frame, middle, variant, source, seed, size):
    names = (
        ["variant-III", "variant-IV", "variant-V"]
        if variant == "alternating"
        else [variant]
    )
    queues = {}
    lineage = {}
    for name in names:
        rows, digest = source.load(name)
        rank = rows["sample_id"].map(
            lambda key: stable_hash(seed, "variant-order", key)
        )
        queues[name] = rows.loc[rank.sort_values(kind="stable").index]
        lineage[name] = digest
    used = set()
    segments = []
    affected = np.zeros(len(frame), dtype=bool)
    first, last = middle
    for ordinal, start in enumerate(range(first, last, size)):
        end = min(start + size, last)
        if variant == "alternating" and ordinal % 2:
            segments.append(frame.iloc[start:end])
            continue
        name = (
            names[(ordinal // 2) % len(names)] if variant == "alternating" else names[0]
        )
        rows = queues[name]
        chosen = rows.loc[~rows["fingerprint"].isin(used)].head(end - start)
        if len(chosen) != end - start:
            raise ScenarioBlocked(
                f"{name} has insufficient distinct rows for an affected window."
            )
        used.update(chosen["fingerprint"])
        segments.append(chosen)
        affected[start:end] = True
    return (
        pd.concat([frame.iloc[:first], *segments, frame.iloc[last:]]),
        affected,
        lineage,
    )


def real_scenario(context, scenario, variant, seed, source):
    model = context["model"]
    base = context["base"]
    policy = context["policy"]
    size = policy["window_size"]
    if scenario == "S0" and model == "baf-mlp":
        base = base.loc[base["month"].eq("6")]
    base = base.reset_index(drop=True)
    frame = base.copy()
    # Align the injected intervals to window boundaries while retaining the real tail.
    full = len(frame) // size
    start = max(1, full // 4) * size
    end = min(full - 1, max(full // 4 + 1, full * 3 // 4)) * size
    affected = np.zeros(len(frame), dtype=bool)
    lineage = {}
    behavioral_case = "S2" if scenario == "S5" else scenario
    if behavioral_case in {"S1", "S2", "S3"}:
        if end <= start:
            raise ScenarioBlocked("Too few full windows for a paired shifted interval.")
        affected[start:end] = True
    if model == "baf-mlp" and behavioral_case in {"S1", "S2"}:
        baf_name = "variant-III" if variant == "no-feedback" else variant
        frame, affected, lineage = baf_variant(
            frame, (start, end), baf_name, source, seed, size
        )
    elif behavioral_case in {"S1", "S2"}:
        segment = frame.iloc[start:end]
        if behavioral_case == "S2":
            counts = (
                context["reference"]["medical_specialty"]
                .value_counts()
                .drop(["Other", "Missing"], errors="ignore")
            )
            if counts.empty:
                raise ScenarioBlocked(
                    "Reference contains no eligible medical specialty."
                )
            specialty = min(counts.index, key=lambda name: (-counts[name], name))
            end = start + context["design"]["diabetes_specialty_shift_windows"] * size
            group = frame.loc[frame["medical_specialty"].eq(specialty)]
            ranked = sorted(
                group.index,
                key=lambda index: (
                    stable_hash(seed, "specialty-order", frame.at[index, "sample_id"]),
                    frame.at[index, "sample_id"],
                ),
            )
            chosen = ranked[: end - start]
            remaining = frame.drop(chosen)
            segment = pd.concat(
                [
                    frame.loc[chosen],
                    remaining.iloc[start : start + end - start - len(chosen)],
                ]
            )
            rest = frame.drop(segment.index)
            frame = pd.concat([rest.iloc[:start], segment, rest.iloc[start:]])
            affected[end:] = False
        else:
            group = (
                segment["age"].eq("Over 60 years")
                if variant == "age"
                else segment["admission_source_id"].eq("Emergency")
            )
            # Move the selected rows toward the leading half of the shift interval.
            split = max(1, len(segment) // size // 2) * size
            preferred = group & segment["sample_id"].map(
                lambda key: (
                    stable_hash(seed, "shift", key) % 100
                    < context["older_priority_percent"]
                )
            )
            if preferred.iloc[:split].all() or not preferred.iloc[split:].any():
                raise ScenarioBlocked(
                    "The selected group does not change exposure during the affected windows."
                )
            segment = prioritize(
                segment, group, seed, context["older_priority_percent"]
            )
            frame = pd.concat([frame.iloc[:start], segment, frame.iloc[end:]])
            affected[start + split : end] = False
    frame = frame.reset_index(drop=True)
    if behavioral_case == "S3" or (
        model == "diabetes-logreg" and behavioral_case == "S2"
    ):
        if behavioral_case == "S3":
            group = (
                pd.to_numeric(frame["customer_age"]).ge(50)
                if model == "baf-mlp"
                else frame["age"].eq("Over 60 years")
            )
        else:
            group = frame["medical_specialty"].eq(specialty)
        flips = (
            affected
            & group
            & frame["label"].eq(0)
            & frame["probability"].lt(context["threshold"])
        )
        flips &= frame["sample_id"].map(
            lambda key: (
                stable_hash(seed, "shift", key) % 100 < context["hidden_flip_percent"]
            )
        )
        frame.loc[flips, "label"] = 1
    return frame, base, affected, lineage


def qualify(frame, base, affected, context, scenario):
    if not affected.any():
        return {}
    policy = context["policy"]
    threshold = context["threshold"]
    metric = policy["gate"]["metric"]
    result = {
        name: quality(
            rows["label"].to_numpy(), rows["probability"].to_numpy(), threshold, metric
        )
        for name, rows in (
            ("shifted", frame.loc[affected]),
            ("paired", base.loc[affected]),
        )
    }
    shifted, paired = result["shifted"], result["paired"]
    if shifted["primary"] is None or paired["primary"] is None:
        raise ScenarioBlocked("Paired quality check requires both classes.")
    harm = shifted["error"] - paired["error"] > policy["delta_harm"]
    if scenario == "S1":
        if (
            harm
            or shifted["primary"]
            < paired["primary"] - context["gate"]["historical_max_primary_loss"]
        ):
            raise ScenarioBlocked(
                "Candidate covariate shift fails the stable quality limits."
            )
        if context["model"] == "baf-mlp":
            mapping = context["mapping"]
            for rows in (frame, base):
                rows["prediction"] = np.where(
                    rows["probability"] >= threshold, mapping["1"], mapping["0"]
                )
            try:
                comparison = run_drift(
                    base.loc[affected],
                    frame.loc[affected],
                    context["schema"],
                    context["drift"],
                )
            except ValueError as exc:
                raise ScenarioBlocked(f"Variant drift check failed: {exc}") from exc
            if not comparison.get("has_drift"):
                raise ScenarioBlocked(
                    "Variant does not meet the locked Evidently input drift threshold."
                )
            result["paired_drift"] = comparison
    elif not harm or shifted["primary"] >= paired["primary"]:
        raise ScenarioBlocked(
            "Expected quality degradation did not validate against paired data."
        )
    return result


def windows(manifest, ids):
    size = manifest["policy"]["window_size"]
    return [
        {
            "ordinal": ordinal,
            "start": start,
            "end": start + len(keys),
            "full": len(keys) == size,
            "starts_at": timestamp(manifest, start),
            "ends_at": timestamp(manifest, start + len(keys)),
            "membership_sha256": json_digest(keys),
        }
        for ordinal, start in enumerate(range(0, len(ids), size), 1)
        for keys in [ids[start : start + size]]
    ]


def seal_episode(
    public,
    restricted,
    frame,
    reference,
    context,
    scenario,
    variant,
    seed,
    qualification,
    affected,
    lineage,
):
    frame = frame.reset_index(drop=True)
    check_ids(frame)
    if not len(frame):
        raise ScenarioBlocked("Episode is empty.")
    schema, policy = context["schema"], context["policy"]
    mapping = context["mapping"]
    design = context["design"]
    factors = {
        "delay": context["feedback_delay_windows"][
            "delayed_tight" if scenario == "S5" else "normal"
        ],
        "factor": context["tight_quota_factor"] if scenario == "S5" else 1,
        "collection_percent": context["collection_quota_percent"],
    }
    key = f"{context['model']}/{seed}/{scenario}/{variant}"
    manifest = {
        "episode": key,
        "scope": context["scope"],
        "model": context["model"],
        "scenario": scenario,
        "variant": variant,
        "seed": seed,
        "clock_start": design["clock_start"],
        "seconds_per_sample": design["seconds_per_sample"],
        "design_sha256": json_digest(design),
        "pilot_lock_sha256": design["pilot_lock_sha256"],
        "snapshot_id": policy["snapshot_id"],
        "source_sha256": {**context["source_sha256"], **lineage},
        "schema": schema,
        "policy": policy,
        "reference": context["statistics"],
        "gate": context["gate"],
        "threshold": context["threshold"],
        "class_mapping": mapping,
        "budget": factors,
        "pool_percent": context["pool_percent"],
        "drift": context["drift"],
    }
    ids = frame["sample_id"].tolist()
    size = policy["window_size"]
    manifest["windows"] = windows(manifest, ids)
    eligible = pd.Series(True, index=frame.index)
    if scenario == "S4":
        older = (
            pd.to_numeric(frame["customer_age"]).ge(50)
            if context["model"] == "baf-mlp"
            else frame["age"].eq("Over 60 years")
        )
        eligible = older | frame["sample_id"].map(
            lambda key: (
                stable_hash(seed, "feedback", key) % 100
                >= context["older_priority_percent"]
            )
        )
    if variant == "no-feedback":
        eligible[:] = False
    samples = frame[["sample_id", *schema["feature_order"], "probability"]].copy()
    samples["observed_at"] = [timestamp(manifest, tick) for tick in range(len(frame))]
    private = pd.DataFrame(
        {
            "sample_id": ids,
            "label": frame["label"].astype(int),
            "affected": affected.astype(int),
            "available_at": [
                feedback_tick(seed, sample_id, position, size, factors["delay"])
                if available
                else -1
                for position, (sample_id, available) in enumerate(
                    zip(ids, eligible, strict=True)
                )
            ],
        }
    )
    sealed = publish(
        public / key,
        manifest,
        {
            "samples.csv": samples,
            "reference.csv": reference[[*schema["feature_order"], "prediction"]],
        },
    )
    publish(
        restricted / key,
        {
            "public_sha256": sealed["sha256"],
            "qualification": qualification,
        },
        {"labels.csv": private},
        private=True,
    )
    return {"episode": key, "status": "READY", "manifest_sha256": sealed["sha256"]}


def fixture_context(context):
    size = 64
    rows = size * context["design"]["fixture_windows"]
    model = context["model"]
    features = (
        ["customer_age"]
        if model == "baf-mlp"
        else ["age", "admission_source_id", "medical_specialty"]
    )
    labels = np.arange(rows) % 4 == 0
    frame = pd.DataFrame(
        {
            "sample_id": [f"fixture-{model}-{index}" for index in range(rows)],
            "label": labels.astype(int),
            "probability": np.where(labels, 0.99, 0.01),
        }
    )
    if model == "baf-mlp":
        frame["customer_age"] = 60
    else:
        frame["age"], frame["admission_source_id"], frame["medical_specialty"] = (
            "Over 60 years",
            "Emergency",
            "Cardiology",
        )
    mapping = {"0": "negative", "1": "positive"}
    reference = frame.iloc[:size].copy()
    reference["prediction"] = np.where(
        reference["label"].eq(1), mapping["1"], mapping["0"]
    )
    policy = context["policy"]
    return {
        **context,
        "base": frame,
        "threshold": 0.5,
        "mapping": mapping,
        "reference": reference,
        "statistics": {"rows": rows, "errors": 0, "atc_threshold": 0.5},
        "schema": {
            "feature_order": features,
            "numeric_features": ["customer_age"] if model == "baf-mlp" else [],
            "categorical_features": [] if model == "baf-mlp" else features,
        },
        "policy": {
            **policy,
            "window_size": size,
            "m1": 16,
            "m2": 16,
            "min_positive_labels": 1,
            "retrain": {"rows": 8, "positives": 1},
            "gate": {**policy["gate"], "rows": 8, "positives": 1},
        },
        "source_sha256": {},
    }


def fixture_scenario(context, scenario):
    frame = context["base"].copy()
    affected = np.zeros(len(frame), dtype=bool)
    if scenario in {"S2", "S3", "S5"}:
        affected[64:] = True
        positions = np.arange(len(frame))
        frame.loc[affected & frame["label"].eq(0) & (positions % 7 != 1), "label"] = 1
    return frame, affected


def prepare(
    model,
    scope,
    public,
    restricted,
    *,
    pilot=None,
    champion=None,
    snapshot=None,
    benchmark=None,
    variant_dir=None,
    scenarios=None,
    seeds=None,
):
    design, lock = design_and_lock()
    paths = [
        path
        for path in (pilot, champion, snapshot, benchmark, variant_dir)
        if path is not None
    ]
    assert_separate(public, restricted)
    for path in paths:
        assert_separate(public, restricted, path)
    policy = lock["models"][model]
    defaults = lock["benchmark_seeds" if scope == "benchmark" else "pilot_seeds"]
    seeds = sorted(set(defaults if seeds is None else seeds))
    if not seeds or not set(seeds) <= set(defaults):
        raise ValueError("Seed outside the locked experiment split.")
    context = {
        **lock,
        "design": design,
        "policy": policy,
        "scope": scope,
        "model": model,
        "drift": {
            key: design[key]
            for key in ("drift_min_samples", "drift_threshold", "evidently_version")
        },
    }
    if scope == "fixture":
        context = fixture_context(context)
    else:
        if (
            pilot is None
            or champion is None
            or (scope == "benchmark" and benchmark is None)
        ):
            raise ValueError(
                "Supply the Pilot bundle, Champion and the benchmark bundle when required."
            )
        manifest, schema, base, reference, mapping, statistics = read_base(
            pilot, benchmark, champion, scope, policy
        )
        if (
            manifest["model"] != model
            or manifest["design_sha256"] != lock["design_sha256"]
        ):
            raise ValueError("Wrong model or Pilot design.")
        context.update(
            pilot_manifest=manifest,
            schema=schema,
            base=base,
            reference=reference,
            mapping=mapping,
            statistics=statistics,
            threshold=policy["champion"]["decision_threshold"],
            champion=champion,
            source_sha256={
                "pilot": sha256(pilot / "manifest.json"),
                **(
                    {"benchmark": sha256(benchmark / "manifest.json")}
                    if scope == "benchmark"
                    else {}
                ),
            },
        )
    sources = VariantSource(variant_dir, snapshot, context)
    results = []
    for seed in seeds:
        for scenario, variant in variants(design, model):
            if scenarios and scenario not in scenarios:
                continue
            try:
                if scope == "fixture":
                    frame, affected = fixture_scenario(context, scenario)
                    qualification, lineage = {}, {}
                else:
                    frame, base, affected, lineage = real_scenario(
                        context, scenario, variant, seed, sources
                    )
                    qualification = qualify(frame, base, affected, context, scenario)
                results.append(
                    seal_episode(
                        public,
                        restricted,
                        frame,
                        context["reference"],
                        context,
                        scenario,
                        variant,
                        seed,
                        qualification,
                        affected,
                        lineage,
                    )
                )
            except ScenarioBlocked as exc:
                results.append(
                    {
                        "episode": f"{model}/{seed}/{scenario}/{variant}",
                        "status": "BLOCKED",
                        "reason": str(exc),
                    }
                )
    suffix = "-".join(sorted(scenarios or [])) or "all"
    filename = f"index-{model}-{scope}-{suffix}-{'-'.join(map(str, seeds))}.json"
    index = {
        "version": 1,
        "model": model,
        "scope": scope,
        "design_sha256": json_digest(design),
        "episodes": results,
    }
    write_json(public / filename, index)
    return public / filename, index

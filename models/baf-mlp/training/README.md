# BAF-MLP Training Workspace

Create a PyTorch Training Workspace and upload `train.py`, `requirements.txt` and `config.json`. Set the entry point to `train.py` and use a CPU profile with 4 GiB of memory or more. Adjust the epoch budget in `config.json` for a shorter validation run.

Upload the full `Base.csv` into the Workspace at `data/Base.csv`. Training Workspace Input supports up to 500 MiB per CSV via presigned upload and 1 GiB across all Input files. The editor shows a read-only sample for CSVs larger than 1 MiB. The trainer also accepts existing `data/Base-*.csv` shards.

The trainer fits preprocessing on months 0–3, selects the threshold using month 4, and evaluates on month 5. Months 6–7 are reserved for replay.

In **Assign Training to Model Project**, select `Model/model.pt` as the predictor, `Metadata/preprocessor.skops` as the Transformer and `Metadata/input_schema.json` as the input schema. You can also choose `Metadata/metrics.json` and `Metadata/params.json`. Build, register and deploy the version, then send its endpoint a JSON object with the 30 raw features. The prediction is the PyTorch model's logit.

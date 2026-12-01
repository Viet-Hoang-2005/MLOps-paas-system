# BAF-MLP Training Workspace

Create a PyTorch Training Workspace and upload `train.py`, `requirements.txt` and `config.json`. Set the entry point to `train.py` and use a CPU profile with 4 GiB of memory or more. Adjust the epoch budget in `config.json` for a shorter validation run.

Upload `Base.csv` under `data/` if it fits the 100 MiB file limit. For the full BAF dataset, run the following command from the repository root and upload the resulting CSV parts under `data/` in the Workspace. Each part keeps the header and the trainer reads the parts in order.

```shell
python models/baf-mlp/training/prepare_data.py models/baf-mlp/data/Base.csv models/baf-mlp/data/workspace
```

The trainer fits preprocessing on months 0–3, selects the threshold using month 4, and evaluates on month 5. Months 6–7 are reserved for replay.

In **Assign Training to Model Project**, select `Model/model.pt` as the predictor, `Metadata/preprocessor.skops` as the Transformer and `Metadata/input_schema.json` as the input schema. You can also choose `Metadata/metrics.json` and `Metadata/params.json`. Build, register and deploy the version, then send its endpoint a JSON object with the 30 raw features. The prediction is the PyTorch model's logit.

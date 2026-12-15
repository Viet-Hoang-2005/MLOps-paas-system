from pathlib import Path


def test_image_keeps_single_row_inference_single_threaded():
    dockerfile = (Path(__file__).parents[1] / "Dockerfile").read_text()
    assert "ENV OMP_NUM_THREADS=1" in dockerfile.splitlines()

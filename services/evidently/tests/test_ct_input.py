import hashlib
from contextlib import nullcontext
from types import SimpleNamespace
from unittest.mock import Mock

import pytest

from src import ct_input


def test_load_current_reads_only_accepted_frozen_rows(monkeypatch):
    body = (
        b'{"features":{"age":40},"prediction":"yes","quality":"accepted"}\n'
        b'{"features":{"age":99},"prediction":"no","quality":"rejected"}\n'
    )
    response = SimpleNamespace(raise_for_status=Mock(), iter_content=lambda **_: [body[:9], body[9:]])
    get = Mock(return_value=nullcontext(response))
    monkeypatch.setattr(ct_input.requests, "get", get)
    result = ct_input.load_current("https://storage.example/current", hashlib.sha256(body).hexdigest())
    assert result.to_dict(orient="records") == [{"age": 40, "prediction": "yes"}]


def test_reference_fails_closed_on_checksum_mismatch(monkeypatch):
    response = SimpleNamespace(raise_for_status=Mock(), iter_content=lambda **_: [b"age,prediction\n40,yes"])
    monkeypatch.setattr(ct_input.requests, "get", Mock(return_value=nullcontext(response)))
    with pytest.raises(ValueError, match="checksum mismatch"):
        ct_input.load_reference("https://storage.example/reference", "0" * 64)

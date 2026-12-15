import hashlib
from dataclasses import dataclass

import boto3
from botocore.config import Config
from botocore.exceptions import ClientError
from django.conf import settings
from django.utils.http import content_disposition_header


@dataclass(frozen=True)
class StoredObject:
    key: str
    uri: str
    checksum: str
    size_bytes: int
    content_type: str
    etag: str = ""


def _drop_empty_put_expect(request, **_kwargs):
    # MinIO replies 200 OK immediately on 0-byte PutObject; Expect: 100-continue
    # leaves an unread response in the urllib3 keep-alive socket for the next call.
    if str(request.headers.get("Content-Length", "")) in {"0", "b'0'"} or request.headers.get("Content-Length") == b"0":
        request.headers.pop("Expect", None)


class S3Storage:
    def __init__(self, client=None, bucket=None, client_config=None):
        # SigV4 signs Content-Length, which bounds what a presigned PUT can upload.
        s3_config = {"addressing_style": "path"} if settings.AWS_S3_ENDPOINT_URL else None
        config = Config(signature_version="s3v4", s3=s3_config)
        if client_config is not None:
            config = config.merge(client_config)
        self._config = config
        kwargs = {"region_name": settings.AWS_S3_REGION_NAME, "config": config}
        if settings.AWS_S3_ENDPOINT_URL:
            kwargs["endpoint_url"] = settings.AWS_S3_ENDPOINT_URL
        self.client = client or boto3.client("s3", **kwargs)
        if client is None and settings.AWS_S3_ENDPOINT_URL:
            self.client.meta.events.register("before-send.s3.PutObject", _drop_empty_put_expect)
        self._custom_client = client is not None
        self._public_client = None
        self.bucket = bucket or settings.AWS_STORAGE_BUCKET_NAME

    def _presign_client(self, public: bool):
        if not public or self._custom_client:
            return self.client
        public_endpoint = getattr(settings, "AWS_S3_PUBLIC_ENDPOINT_URL", None)
        if not public_endpoint or public_endpoint == settings.AWS_S3_ENDPOINT_URL:
            return self.client
        if self._public_client is None:
            public_config = self._config.merge(Config(signature_version="s3v4", s3={"addressing_style": "path"}))
            self._public_client = boto3.client(
                "s3",
                region_name=settings.AWS_S3_REGION_NAME,
                endpoint_url=public_endpoint,
                config=public_config,
            )
        return self._public_client

    def put(self, key, body, content_type="application/octet-stream"):
        payload = body.read() if hasattr(body, "read") else body
        if isinstance(payload, str):
            payload = payload.encode()
        checksum = hashlib.sha256(payload).hexdigest()
        self.client.put_object(
            Bucket=self.bucket, Key=key, Body=payload, ContentType=content_type, Metadata={"sha256": checksum}
        )
        return StoredObject(key, f"s3://{self.bucket}/{key}", checksum, len(payload), content_type)

    def upload_fileobj(
        self,
        fileobj,
        key: str,
        content_type: str = "application/octet-stream",
        checksum: str = "",
        size_bytes: int = 0,
        *,
        create_only: bool = False,
    ) -> StoredObject:
        extra_args = {"ContentType": content_type}
        if checksum:
            extra_args["Metadata"] = {"sha256": checksum}
        uri = f"s3://{self.bucket}/{key}"
        if create_only:
            try:
                self.client.put_object(
                    Body=fileobj, Bucket=self.bucket, Key=key, IfNoneMatch="*", ContentLength=size_bytes, **extra_args
                )
            except ClientError as exc:
                if exc.response["Error"]["Code"] not in {"PreconditionFailed", "412"}:
                    raise
                existing = self.head(uri)
                if existing.checksum != checksum or existing.size_bytes != size_bytes:
                    raise
        else:
            self.client.upload_fileobj(Fileobj=fileobj, Bucket=self.bucket, Key=key, ExtraArgs=extra_args)
        return StoredObject(
            key=key,
            uri=uri,
            checksum=checksum,
            size_bytes=size_bytes,
            content_type=content_type,
        )

    def open_stream(self, uri: str, *, expected_etag=None):
        bucket, key = self.parse_uri(uri)
        condition = {"IfMatch": expected_etag} if expected_etag else {}
        response = self.client.get_object(Bucket=bucket, Key=key, **condition)
        return response["Body"], response.get("ContentLength"), response.get("ContentType", "application/octet-stream")

    def download_file(self, uri, destination):
        bucket, key = self.parse_uri(uri)
        self.client.download_file(bucket, key, str(destination))

    def read(self, uri, max_bytes=4 * 1024 * 1024, *, expected_etag=None):
        bucket, key = self.parse_uri(uri)
        condition = {"IfMatch": expected_etag} if expected_etag else {}
        body = self.client.get_object(Bucket=bucket, Key=key, **condition)["Body"]
        try:
            value = body.read(max_bytes + 1)
        finally:
            body.close()
        if len(value) > max_bytes:
            raise ValueError("Object exceeds the allowed read size.")
        return value

    def compute_sha256(self, uri: str, *, expected_etag=None) -> str:
        body, _, _ = self.open_stream(uri, expected_etag=expected_etag)
        hasher = hashlib.sha256()
        try:
            while chunk := body.read(1024 * 1024):
                hasher.update(chunk)
        finally:
            body.close()
        return hasher.hexdigest()

    def head(self, uri: str) -> StoredObject:
        bucket, key = self.parse_uri(uri)
        response = self.client.head_object(Bucket=bucket, Key=key)
        metadata = response.get("Metadata", {})
        etag = response.get("ETag", "").strip('"')
        checksum = metadata.get("sha256") or etag
        return StoredObject(
            key=key,
            uri=uri,
            checksum=checksum,
            size_bytes=response.get("ContentLength", 0),
            content_type=response.get("ContentType", "application/octet-stream"),
            etag=response.get("ETag", ""),
        )

    def presigned_get(self, uri, expires_in=900, *, public=False, filename=None):
        bucket, key = self.parse_uri(uri)
        params = {"Bucket": bucket, "Key": key}
        if filename is not None:
            params["ResponseContentDisposition"] = content_disposition_header(True, filename)
        return self._presign_client(public).generate_presigned_url(
            "get_object", Params=params, ExpiresIn=expires_in
        )

    def presigned_put(self, uri, expires_in=900, content_type=None, size_bytes=None, *, public=False):
        bucket, key = self.parse_uri(uri)
        params = {"Bucket": bucket, "Key": key}
        if content_type:
            params["ContentType"] = content_type
        if size_bytes is not None:
            params["ContentLength"] = size_bytes
        return self._presign_client(public).generate_presigned_url("put_object", Params=params, ExpiresIn=expires_in)

    def delete_prefix(self, prefix):
        paginator = self.client.get_paginator("list_objects_v2")
        for page in paginator.paginate(Bucket=self.bucket, Prefix=prefix):
            objects = [{"Key": item["Key"]} for item in page.get("Contents", [])]
            if objects:
                response = self.client.delete_objects(Bucket=self.bucket, Delete={"Objects": objects})
                errors = response.get("Errors", [])
                if errors:
                    codes = ", ".join(sorted({error.get("Code", "Unknown") for error in errors}))
                    raise RuntimeError(
                        f"Object storage could not delete {len(errors)} of {len(objects)} objects ({codes})."
                    )

    def delete(self, uri):
        bucket, key = self.parse_uri(uri)
        self.client.delete_object(Bucket=bucket, Key=key)

    def copy(self, source_uri, destination_key, checksum=None, content_type=None, size_bytes=None, expected_etag=None):
        source_bucket, source_key = self.parse_uri(source_uri)
        if not checksum or not content_type or size_bytes is None:
            source_head = self.head(source_uri)
            checksum = checksum or source_head.checksum
            content_type = content_type or source_head.content_type
            size_bytes = size_bytes if size_bytes is not None else source_head.size_bytes

        options = {"CopySourceIfMatch": expected_etag} if expected_etag else {}
        if size_bytes > 5 * 1024**3:
            upload = self.client.create_multipart_upload(
                Bucket=self.bucket, Key=destination_key, Metadata={"sha256": checksum}, ContentType=content_type
            )
            upload_id = upload["UploadId"]
            try:
                parts = []
                chunk_size = 128 * 1024**2
                for index, start in enumerate(range(0, size_bytes, chunk_size), start=1):
                    copied = self.client.upload_part_copy(
                        Bucket=self.bucket,
                        Key=destination_key,
                        UploadId=upload_id,
                        PartNumber=index,
                        CopySource={"Bucket": source_bucket, "Key": source_key},
                        CopySourceRange=f"bytes={start}-{min(size_bytes - 1, start + chunk_size - 1)}",
                        **options,
                    )
                    parts.append({"PartNumber": index, "ETag": copied["CopyPartResult"]["ETag"]})
                self.client.complete_multipart_upload(
                    Bucket=self.bucket, Key=destination_key, UploadId=upload_id, MultipartUpload={"Parts": parts}
                )
            except Exception:
                try:
                    self.client.abort_multipart_upload(Bucket=self.bucket, Key=destination_key, UploadId=upload_id)
                except Exception:
                    pass
                raise
            return StoredObject(
                destination_key, f"s3://{self.bucket}/{destination_key}", checksum, size_bytes, content_type
            )
        self.client.copy_object(
            Bucket=self.bucket,
            Key=destination_key,
            CopySource={"Bucket": source_bucket, "Key": source_key},
            Metadata={"sha256": checksum},
            MetadataDirective="REPLACE",
            ContentType=content_type,
            **options,
        )
        return StoredObject(
            destination_key,
            f"s3://{self.bucket}/{destination_key}",
            checksum,
            size_bytes,
            content_type,
        )

    @staticmethod
    def parse_uri(uri):
        if not uri.startswith("s3://"):
            raise ValueError("Expected an s3:// URI")
        bucket, key = uri[5:].split("/", 1)
        return bucket, key

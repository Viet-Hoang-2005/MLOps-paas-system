import uuid
from typing import Any

from django.contrib.auth.models import AbstractBaseUser, BaseUserManager, PermissionsMixin
from django.db import models
from django.utils import timezone


def avatar_path(instance, filename):
    return f"users/{instance.tenant_id}/avatar/{filename}"


class CustomUserManager(BaseUserManager):
    @classmethod
    def normalize_email(cls, email):
        email = super().normalize_email(email)
        return email.strip().lower() if email else ""

    def get_by_natural_key(self, username):
        clean_email = str(username).strip().lower()
        try:
            return self.get(**{f"{self.model.USERNAME_FIELD}__iexact": clean_email})
        except self.model.MultipleObjectsReturned:
            user = (
                self.filter(**{f"{self.model.USERNAME_FIELD}__iexact": clean_email})
                .order_by("-is_active", "-date_joined")
                .first()
            )
            if user:
                return user
            raise self.model.DoesNotExist

    def create_user(self, email, password=None, **extra_fields):
        if not email:
            raise ValueError("Email is required")
        extra_fields.pop("tenant_id", None)
        clean_email = self.normalize_email(email)
        user: Any = self.model(email=clean_email, **extra_fields)
        user.set_password(password) if password else user.set_unusable_password()
        user.save(using=self._db)
        return user

    def create_superuser(self, email, password=None, **extra_fields):
        extra_fields.setdefault("is_staff", True)
        extra_fields.setdefault("is_superuser", True)
        return self.create_user(email, password, **extra_fields)


class CustomUser(AbstractBaseUser, PermissionsMixin):
    public_id = models.UUIDField(default=uuid.uuid4, unique=True, editable=False)
    email = models.EmailField(unique=True, db_index=True)
    tenant_id = models.CharField(max_length=50, unique=True, db_index=True)
    full_name = models.CharField(max_length=255, blank=True)
    description = models.TextField(blank=True)
    pronouns = models.CharField(max_length=30, blank=True)
    company = models.CharField(max_length=150, blank=True)
    avatar = models.ImageField(upload_to=avatar_path, blank=True, null=True, max_length=1024)
    field_of_work = models.CharField(max_length=100, blank=True)
    country = models.CharField(max_length=100, blank=True)
    auth_provider = models.CharField(max_length=20, default="email")
    session_version = models.PositiveBigIntegerField(default=0)
    project_emails_enabled = models.BooleanField(default=True)
    is_active = models.BooleanField(default=True)
    is_staff = models.BooleanField(default=False)
    deleted_at = models.DateTimeField(null=True, blank=True)
    purge_started_at = models.DateTimeField(null=True, blank=True, editable=False)
    purge_next_attempt_at = models.DateTimeField(null=True, blank=True, editable=False)
    date_joined = models.DateTimeField(auto_now_add=True)

    objects = CustomUserManager()
    USERNAME_FIELD = "email"
    REQUIRED_FIELDS = []

    class Meta:
        constraints = [
            models.CheckConstraint(
                condition=(
                    models.Q(purge_started_at__isnull=True) | models.Q(is_active=False, deleted_at__isnull=False)
                ),
                name="identity_user_purge_requires_inactive",
            ),
        ]

    def clean(self):
        super().clean()
        if self.email:
            self.email = self.email.strip().lower()

    def save(self, *args, **kwargs):
        if self.email:
            self.email = self.email.strip().lower()
        if not self.public_id:
            self.public_id = uuid.uuid4()
        self.tenant_id = f"T-{self.public_id}"
        super().save(*args, **kwargs)

    def soft_delete(self):
        self.is_active = False
        self.deleted_at = timezone.now()
        self.session_version = int(self.session_version or 0) + 1
        self.save(update_fields=["is_active", "deleted_at", "session_version"])

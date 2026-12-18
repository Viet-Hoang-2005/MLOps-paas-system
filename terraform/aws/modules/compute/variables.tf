variable "public_subnet_1a_id" {
  type = string
}

variable "private_subnet_1a_id" {
  type = string
}

variable "master_sg_id" {
  type = string
}

variable "worker_sg_id" {
  type = string
}

variable "worker_profile_name" {
  type = string
}

variable "key_name" {
  type    = string
  default = "mlops-keypair"
}

variable "master_instance_type" {
  type    = string
  default = "t3.medium"
}

variable "worker_instance_type" {
  type    = string
  default = "t3.large"
}

variable "master_volume_size" {
  type    = number
  default = 40
}

variable "worker_instance_count" {
  type    = number
  default = 2
}

variable "worker_volume_size" {
  type    = number
  default = 40
}

variable "worker_imds_hop_limit" {
  description = "IMDSv2 hop limit on static worker nodes (2 while core pods use instance profile; lower to 1 once all core pods use Pod-level credentials)."
  type        = number
  default     = 2

  validation {
    condition     = contains([1, 2], var.worker_imds_hop_limit)
    error_message = "worker_imds_hop_limit must be 1 or 2."
  }
}

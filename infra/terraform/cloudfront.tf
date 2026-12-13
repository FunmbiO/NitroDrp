# --- Downloads via CloudFront -----------------------------------------------------------------
# Uploads still go browser -> S3 with presigned multipart URLs. Downloads go through CloudFront:
# S3 -> CloudFront transfer is free and CloudFront's free tier covers 1 TB/month, versus S3's
# internet egress ($0.09/GB after 100 GB). The bucket stays private; only this distribution can read it.
#
# Everything here is optional (var.enable_cloudfront). With it off, the API falls back to S3 presigned
# download URLs, so the app works with no CloudFront at all. CloudFront sometimes needs a one-off account
# verification by AWS Support before it will create a distribution.

locals {
  cloudfront = var.enable_cloudfront ? 1 : 0
}

# These four were created before the switch existed. Moving them to indexed addresses lets an existing
# state adopt the change without destroying and recreating them.
moved {
  from = aws_cloudfront_origin_access_control.files
  to   = aws_cloudfront_origin_access_control.files[0]
}

moved {
  from = aws_cloudfront_public_key.downloads
  to   = aws_cloudfront_public_key.downloads[0]
}

moved {
  from = aws_cloudfront_key_group.downloads
  to   = aws_cloudfront_key_group.downloads[0]
}

moved {
  from = aws_cloudfront_cache_policy.downloads
  to   = aws_cloudfront_cache_policy.downloads[0]
}

resource "aws_cloudfront_origin_access_control" "files" {
  count = local.cloudfront

  name                              = "${var.table_name}-files"
  origin_access_control_origin_type = "s3"
  signing_behavior                  = "always"
  signing_protocol                  = "sigv4"
}

# Download URLs are signed by the API with the private key you generated; CloudFront
# verifies them with this public key. Without a valid, unexpired signature it returns 403.
resource "aws_cloudfront_public_key" "downloads" {
  count = local.cloudfront

  name        = "${var.table_name}-downloads"
  encoded_key = var.cloudfront_public_key_pem

  lifecycle {
    precondition {
      condition     = startswith(trimspace(var.cloudfront_public_key_pem), "-----BEGIN PUBLIC KEY-----")
      error_message = "enable_cloudfront is true, so cloudfront_public_key_pem must hold the contents of cf-public.pem (starting with -----BEGIN PUBLIC KEY-----). Never paste the private key. Or set enable_cloudfront = false to deploy without CloudFront."
    }
  }
}

resource "aws_cloudfront_key_group" "downloads" {
  count = local.cloudfront

  name  = "${var.table_name}-downloads"
  items = [aws_cloudfront_public_key.downloads[0].id]
}

# The signed URL carries response-content-disposition (the download filename), which S3 needs to
# receive. The signature params themselves (Expires, Signature, Key-Pair-Id) are not forwarded.
# TTLs are short so a deleted share's bytes don't linger at the edge.
resource "aws_cloudfront_cache_policy" "downloads" {
  count = local.cloudfront

  name        = "${var.table_name}-downloads"
  min_ttl     = 0
  default_ttl = 300
  max_ttl     = 3600

  parameters_in_cache_key_and_forwarded_to_origin {
    enable_accept_encoding_gzip   = false
    enable_accept_encoding_brotli = false

    cookies_config {
      cookie_behavior = "none"
    }
    headers_config {
      header_behavior = "none"
    }
    query_strings_config {
      query_string_behavior = "whitelist"
      query_strings {
        items = ["response-content-disposition"]
      }
    }
  }
}

# Lets the app's own pages read files from the CDN (not just hand them to the browser), so downloads can show real
# progress, resume after a dropped connection, and go to a phone's share sheet ("Save to Photos"). Only the site's
# own origins, only reads. The signed URL is still what grants access to a file.
resource "aws_cloudfront_response_headers_policy" "downloads" {
  count = local.cloudfront

  name = "${var.table_name}-downloads-cors"

  cors_config {
    access_control_allow_credentials = false
    origin_override                  = true
    access_control_max_age_sec       = 3600

    access_control_allow_headers {
      items = ["Range"]
    }
    access_control_allow_methods {
      items = ["GET", "HEAD", "OPTIONS"]
    }
    access_control_allow_origins {
      items = var.allowed_origins
    }
    access_control_expose_headers {
      items = ["Content-Length", "Content-Range", "Accept-Ranges", "ETag"]
    }
  }
}

resource "aws_cloudfront_distribution" "downloads" {
  count = local.cloudfront

  enabled      = true
  comment      = "NitroDrp downloads"
  price_class  = var.cloudfront_price_class
  http_version = "http2and3"

  origin {
    domain_name              = aws_s3_bucket.files.bucket_regional_domain_name
    origin_id                = "files"
    origin_access_control_id = aws_cloudfront_origin_access_control.files[0].id
  }

  default_cache_behavior {
    target_origin_id           = "files"
    viewer_protocol_policy     = "https-only"
    allowed_methods            = ["GET", "HEAD", "OPTIONS"]
    cached_methods             = ["GET", "HEAD"]
    cache_policy_id            = aws_cloudfront_cache_policy.downloads[0].id
    response_headers_policy_id = aws_cloudfront_response_headers_policy.downloads[0].id
    trusted_key_groups         = [aws_cloudfront_key_group.downloads[0].id]
    compress                   = false
  }

  restrictions {
    geo_restriction {
      restriction_type = "none"
    }
  }

  viewer_certificate {
    cloudfront_default_certificate = true
  }
}

# Only this distribution (not the public) may read objects through the service principal.
data "aws_iam_policy_document" "cloudfront_read" {
  count = local.cloudfront

  statement {
    actions   = ["s3:GetObject"]
    resources = ["${aws_s3_bucket.files.arn}/*"]

    principals {
      type        = "Service"
      identifiers = ["cloudfront.amazonaws.com"]
    }

    condition {
      test     = "StringEquals"
      variable = "AWS:SourceArn"
      values   = [aws_cloudfront_distribution.downloads[0].arn]
    }
  }
}

resource "aws_s3_bucket_policy" "cloudfront_read" {
  count = local.cloudfront

  bucket     = aws_s3_bucket.files.id
  policy     = data.aws_iam_policy_document.cloudfront_read[0].json
  depends_on = [aws_s3_bucket_public_access_block.files]
}

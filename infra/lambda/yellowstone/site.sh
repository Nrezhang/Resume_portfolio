#!/usr/bin/env bash
set -euo pipefail

bucket=henry-portfolio-767397760523
account=767397760523
distribution=E2PWX5RRZL741F
table="arn:aws:dynamodb:us-east-1:$account:table/henry-portfolio-content"
source_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
keys=(yellowstone yellowstone/ yellowstone/index.html)

case "${1:-}" in
  publish)
    content_file="${2:-"$source_dir/content.example.json"}"
    item_file="$(mktemp)"
    trap 'rm -f -- "$item_file"' EXIT
    node - "$content_file" "$item_file" <<'JS'
const { readFileSync, writeFileSync } = require('node:fs');
const content = JSON.parse(readFileSync(process.argv[2], 'utf8'));
if (typeof content?.message !== 'string' || !content.message.trim()) {
  throw new Error('Yellowstone content needs a nonempty message.');
}
writeFileSync(process.argv[3], JSON.stringify({
  id: { S: 'yellowstone' },
  content: { S: JSON.stringify({ message: content.message }) },
}));
JS
    aws dynamodb put-item --region us-east-1 --table-name "$table" --item "file://$item_file"
    for key in "${keys[@]}"; do
      aws s3api put-object --bucket "$bucket" --expected-bucket-owner "$account" \
        --key "$key" --body "$source_dir/index.html" --content-type 'text/html; charset=utf-8' \
        --cache-control 'public,max-age=0,must-revalidate' >/dev/null
    done
    ;;
  remove)
    aws dynamodb delete-item --region us-east-1 --table-name "$table" \
      --key '{"id":{"S":"yellowstone"}}'
    for key in "${keys[@]}"; do
      aws s3api delete-object --bucket "$bucket" --expected-bucket-owner "$account" \
        --key "$key" >/dev/null
    done
    ;;
  *)
    echo "Usage: bash infra/lambda/yellowstone/site.sh publish [content.json] | remove" >&2
    exit 2
    ;;
esac

aws cloudfront create-invalidation --distribution-id "$distribution" \
  --paths /yellowstone /yellowstone/ /yellowstone/index.html \
  --query 'Invalidation.Id' --output text

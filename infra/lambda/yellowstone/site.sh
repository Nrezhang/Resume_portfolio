#!/usr/bin/env bash
set -euo pipefail

bucket=henry-portfolio-767397760523
account=767397760523
distribution=E2PWX5RRZL741F
table="arn:aws:dynamodb:us-east-1:$account:table/henry-portfolio-content"
source_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
keys=(yellowstone yellowstone/ yellowstone/index.html yellowstone/style.css yellowstone/app.js yellowstone/calendar.mjs yellowstone/sync.mjs yellowstone/routes.json yellowstone/lodge.jpg)

upload() {
  aws s3api put-object --bucket "$bucket" --expected-bucket-owner "$account" \
    --key "$1" --body "$source_dir/public/$2" --content-type "$3" \
    --cache-control 'public,max-age=0,must-revalidate' >/dev/null
}

case "${1:-}" in
  seed)
    node "$source_dir/seed.js" "${2:-}" "$table"
    ;;
  deploy)
    upload yellowstone/lodge.jpg lodge.jpg 'image/jpeg'
    upload yellowstone/style.css style.css 'text/css; charset=utf-8'
    upload yellowstone/app.js app.js 'text/javascript; charset=utf-8'
    upload yellowstone/calendar.mjs calendar.mjs 'text/javascript; charset=utf-8'
    upload yellowstone/sync.mjs sync.mjs 'text/javascript; charset=utf-8'
    upload yellowstone/routes.json routes.json 'application/json; charset=utf-8'
    for key in "${keys[@]:0:3}"; do
      upload "$key" index.html 'text/html; charset=utf-8'
    done
    ;;
  verify)
    for key in "${keys[@]}"; do
      filename="${key##*/}"
      if [[ "$key" == yellowstone || "$key" == yellowstone/ ]]; then filename=index.html; fi
      if ! curl -fsS --max-time 10 "https://www.henryszhang.dev/$key" | cmp -s "$source_dir/public/$filename" -; then
        echo "Yellowstone deploy has not reached /$key." >&2
        exit 1
      fi
    done
    status="$(curl -sS --max-time 10 -o /dev/null -w '%{http_code}' https://www.henryszhang.dev/api/yellowstone/plan)"
    [[ "$status" == 401 ]] || { echo "Expected the private plan to require sign-in, got $status." >&2; exit 1; }
    ;;
  remove)
    for id in yellowstone-plan yellowstone; do
      aws dynamodb delete-item --region us-east-1 --table-name "$table" \
        --key "{\"id\":{\"S\":\"$id\"}}"
    done
    for key in "${keys[@]}"; do
      aws s3api delete-object --bucket "$bucket" --expected-bucket-owner "$account" \
        --key "$key" >/dev/null
    done
    aws cloudfront create-invalidation --distribution-id "$distribution" \
      --paths /yellowstone '/yellowstone/*' --query 'Invalidation.Id' --output text
    ;;
  *)
    echo "Usage: bash infra/lambda/yellowstone/site.sh seed TRIP.json | deploy | verify | remove" >&2
    exit 2
    ;;
esac

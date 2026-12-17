# Yellowstone

The page uses the portfolio's existing S3 bucket and CloudFront distribution. Its public sign-in screen is unlisted and asks search engines to skip it. The API verifies the Google ID token before returning page content. Portfolio Studio editors can sign in, and people in the `yellowstoneAllowedEmails` array in the AWS admin auth secret can view Yellowstone. That guest list does not grant editor access.

Edit `index.html` for the public sign-in screen. After the API is deployed, run `bash infra/lambda/yellowstone/site.sh publish` from the repository root to publish the example at [www.henryszhang.dev/yellowstone](https://www.henryszhang.dev/yellowstone). For private content, keep a copy of `content.example.json` outside this public repository, edit its `message`, and pass the file path after `publish`. The script stores that content in a separate DynamoDB item.

Run `bash infra/lambda/yellowstone/site.sh remove` to remove the content item and take the sign-in page offline. Delete this folder and deploy the API again to remove the unused endpoint. Both script commands invalidate only the three Yellowstone URLs. S3 retains older versions of the sign-in screen under the bucket's versioning policy.

The portfolio's production sync needs to exclude `yellowstone` and `yellowstone/*` so its `--delete` flag leaves these objects alone. Keep the exclusion until you take the page offline. After cleanup, you can remove it from the deploy workflow.

#!/usr/bin/env bash
set -euo pipefail

if [[ $# != 1 ]]; then
  echo 'Usage: bash scripts/submit-cloud-build.sh <git-ref>' >&2
  exit 2
fi
: "${GOOGLE_CLOUD_PROJECT:?Set the Google Cloud project ID}"
: "${CLOUD_BUILD_SERVICE_ACCOUNT:?Set the Google Cloud Build service account email}"
: "${GHCR_REPOSITORY:?Set the GitHub owner/repository}"
: "${GHCR_USERNAME:?Set the GitHub username that owns the GHCR token}"
: "${VITE_APP_URL:?Set the same VITE_APP_URL used in GitHub Actions}"
export APP_URL="$VITE_APP_URL"
export DATABASE_PROVIDER="${DATABASE_PROVIDER:-postgresql}"

repo_root=$(git rev-parse --show-toplevel)
bash "$repo_root/scripts/check-container-build.sh"
if [[ ! $GHCR_REPOSITORY =~ ^[a-zA-Z0-9-]+/[a-zA-Z0-9][a-zA-Z0-9_.-]*$ ||
      ! $GHCR_USERNAME =~ ^[a-zA-Z0-9-]+$ ]]; then
  echo 'Check GHCR_REPOSITORY (owner/repository) and GHCR_USERNAME.' >&2
  exit 2
fi

commit=$(git -C "$repo_root" rev-parse --verify --end-of-options "$1^{commit}")
image="ghcr.io/$(printf '%s' "$GHCR_REPOSITORY" | tr '[:upper:]' '[:lower:]')"
source=$(mktemp -d "${TMPDIR:-/tmp}/xianfeng-cloud-build.XXXXXXXX")
trap 'rm -rf "$source"' EXIT
git -C "$repo_root" archive "$commit" | tar -x -C "$source"

gcloud builds submit "$source" \
  --project="$GOOGLE_CLOUD_PROJECT" \
  --region="${CLOUD_BUILD_REGION:-global}" \
  --service-account="projects/$GOOGLE_CLOUD_PROJECT/serviceAccounts/$CLOUD_BUILD_SERVICE_ACCOUNT" \
  --config="$source/cloudbuild.yaml" \
  --substitutions="_APP_URL=$APP_URL,_DATABASE_PROVIDER=$DATABASE_PROVIDER,_GHCR_IMAGE=$image,_GHCR_USERNAME=$GHCR_USERNAME,_SOURCE_URL=https://github.com/$GHCR_REPOSITORY,_SOURCE_SHA=$commit"

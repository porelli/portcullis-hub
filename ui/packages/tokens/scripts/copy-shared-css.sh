#!/usr/bin/env bash
# copy-shared-css.sh - Copy shared CSS files from a built dist to this repo.
# Usage: copy-shared-css.sh <dist-shared-dir>
# Verifies the dist's SHA256SUMS, copies files per scripts/shared-css.copies,
# writes scripts/shared-css.sha256, and runs check-shared-css.sh.
set -euo pipefail

if [[ $# -ne 1 ]]; then
  echo "copy-shared-css: usage: copy-shared-css.sh <dist-shared-dir>" >&2
  exit 1
fi

dist_dir="$1"

if [[ ! -d "$dist_dir" ]]; then
  echo "copy-shared-css: $dist_dir is not a directory" >&2
  exit 1
fi

if [[ ! -f "$dist_dir/SHA256SUMS" ]]; then
  echo "copy-shared-css: $dist_dir/SHA256SUMS not found" >&2
  exit 1
fi

cd "$(dirname "$0")/.."

if command -v sha256sum >/dev/null 2>&1; then
  sha() { sha256sum "$1" | cut -d' ' -f1; }
else
  sha() { shasum -a 256 "$1" | cut -d' ' -f1; }
fi

# Verify the dist: every row in SHA256SUMS must match its file
echo "copy-shared-css: verifying $dist_dir/SHA256SUMS..."

while IFS= read -r line; do
  # Skip blank lines
  if [[ -z "$line" ]]; then
    continue
  fi

  # Split into exactly 2 fields
  read -r want_hash file_path <<< "$line"

  if [[ -z "$want_hash" || -z "$file_path" ]]; then
    echo "copy-shared-css: bad SHA256SUMS row: $line" >&2
    exit 1
  fi

  full_path="$dist_dir/$file_path"
  if [[ ! -f "$full_path" ]]; then
    echo "copy-shared-css: $file_path in SHA256SUMS but $full_path not found" >&2
    exit 1
  fi

  got_hash=$(sha "$full_path")
  if [[ "$got_hash" != "$want_hash" ]]; then
    echo "copy-shared-css: $file_path sha256 $got_hash, want $want_hash" >&2
    exit 1
  fi
done < "$dist_dir/SHA256SUMS"

# Check copies table exists
if [[ ! -f scripts/shared-css.copies ]]; then
  echo "copy-shared-css: scripts/shared-css.copies not found" >&2
  exit 1
fi

# Parse the dist's SHA256SUMS into parallel arrays
dist_paths=()
dist_hashes=()

while IFS= read -r line; do
  if [[ -z "$line" ]]; then
    continue
  fi

  read -r hash path <<< "$line"
  if [[ -n "$hash" && -n "$path" ]]; then
    dist_paths+=("$path")
    dist_hashes+=("$hash")
  fi
done < "$dist_dir/SHA256SUMS"

# Copy each file from the copies table
echo "copy-shared-css: copying files..."

while IFS= read -r line; do
  # Skip comments and blank lines
  if [[ -z "$line" || "$line" =~ ^[[:space:]]*# ]]; then
    continue
  fi

  read -r shared_path repo_path <<< "$line"

  if [[ -z "$shared_path" || -z "$repo_path" ]]; then
    echo "copy-shared-css: bad row in shared-css.copies: $line" >&2
    exit 1
  fi

  # Check the shared path is in the dist
  found=0
  for i in "${!dist_paths[@]}"; do
    if [[ "${dist_paths[$i]}" == "$shared_path" ]]; then
      found=1
      break
    fi
  done

  if [[ $found -eq 0 ]]; then
    echo "copy-shared-css: $shared_path in copies table but not in $dist_dir/SHA256SUMS" >&2
    exit 1
  fi

  # Create parent directory if needed
  repo_dir="$(dirname "$repo_path")"
  if [[ ! -d "$repo_dir" ]]; then
    mkdir -p "$repo_dir"
  fi

  # Copy the file
  cp "$dist_dir/$shared_path" "$repo_path"
done < scripts/shared-css.copies

# Write the pin
echo "copy-shared-css: writing scripts/shared-css.sha256..."
cp "$dist_dir/SHA256SUMS" scripts/shared-css.sha256

# Run the check
echo "copy-shared-css: running check..."
bash scripts/check-shared-css.sh

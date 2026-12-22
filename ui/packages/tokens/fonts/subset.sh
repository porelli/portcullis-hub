#!/usr/bin/env bash
# Regenerates the two woff2 subsets in this folder from the pinned upstream
# variable fonts, and copies the upstream licence files beside them.
#
#   ui/packages/tokens/fonts/subset.sh   (needs curl, unzip and Python 3.12;
#                                         PYTHON=/path/to/python3.12 to pick one)
#
# Inputs (pinned, verified by sha256 before use):
#   Inter 4.1          https://github.com/rsms/inter/releases/download/v4.1/Inter-4.1.zip
#   JetBrains Mono 2.304 https://github.com/JetBrains/JetBrainsMono/releases/download/v2.304/JetBrainsMono-2.304.zip
#   fonttools 4.69.1 (pyftsubset, varLib.instancer) and brotli 1.2.1 from PyPI,
#   installed with --require-hashes into a fresh venv.
#
# Each download goes into its own new empty temp directory, the venv into
# another; Python always runs with -I. The temp directories are left for the
# OS to clean up.
#
# Codepoints: the latin set the earlier fontsource files carried (decoded
# from their cmaps, per font), plus the Arrows block U+2190-21FF. Inter's
# opsz axis is pinned at its default (14), so both files keep only wght.
# Layout features: the ones the earlier files carried.
#
# Outputs: byte-identical on every rerun. The script builds them in a temp
# directory, checks them against inter_out_sha / jbm_out_sha below and only
# then copies them here, so a mismatch fails and leaves this folder as it
# is. After a deliberate change (codepoints, features, versions), set the
# two values to the new hashes the error prints.
set -euo pipefail

# fontTools stamps head.modified with this instead of the clock, so a rerun
# gives byte-identical files (2024-11-15T00:00:00Z, the Inter 4.1 release day).
export SOURCE_DATE_EPOCH=1731628800

here=$(cd "$(dirname "$0")" && pwd)
py=${PYTHON:-python3.12}

inter_url=https://github.com/rsms/inter/releases/download/v4.1/Inter-4.1.zip
inter_zip_sha=9883fdd4a49d4fb66bd8177ba6625ef9a64aa45899767dde3d36aa425756b11e
inter_ttf_sha=4989b125924991b90d05b2d16e0e388c48f7d5bb8b30539bbf9c755278d0ccaf
inter_lic_sha=262481e844521b326f5ecd053e59b98c8b2da78c8ee1bdbb6e8174305e54935a

jbm_url=https://github.com/JetBrains/JetBrainsMono/releases/download/v2.304/JetBrainsMono-2.304.zip
jbm_zip_sha=6f6376c6ed2960ea8a963cd7387ec9d76e3f629125bc33d1fdcd7eb7012f7bbf
jbm_ttf_sha=662a196d58f1183bf2d77428b6d5283fe3f45161ab021bea4036bc98e5cac016
jbm_lic_sha=30f0c136e3c88e422d0791acd97238870f9054a9729bc34cf2ff0d4ed8cac4ad

inter_out_sha=6d71af2cb1b026a483391e0b5c4255fe8e44c257e740c4248027a76f3eb50945
jbm_out_sha=c722de3c4bac3f6c4ad11887d94073ef2005f774f87aa657f116ea22d312d0e8

arrows=U+2190-21FF
inter_unicodes="U+0000,U+0020-007E,U+00A0-00AC,U+00AE-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0300-0301,U+0303-0304,U+0308-0309,U+0323,U+2002,U+2009,U+200B,U+2013-2014,U+2018-201A,U+201C-201E,U+2022,U+2026,U+2032-2033,U+2039-203A,U+2044,U+20AC,U+2122,U+2212,U+FEFF,$arrows"
inter_features=calt,ccmp,dnom,frac,locl,numr,pnum,tnum,kern,mark,mkmk
jbm_unicodes="U+000D,U+0020-007E,U+00A0-00FF,U+0102,U+0131,U+0152-0153,U+02BC,U+02C6,U+02DA,U+02DC,U+0300-0301,U+0303-0304,U+0308-0309,U+0323,U+2013-2014,U+2018-201A,U+201C-201E,U+2022,U+2026,U+2032-2033,U+2039-203A,U+2044,U+20AC,U+2122,U+2212,U+2215,U+FEFF,$arrows"
jbm_features=calt,ccmp,frac,locl,mark

sha256_check() { # <expected> <file>
  local got
  if command -v sha256sum >/dev/null; then got=$(sha256sum "$2" | cut -d' ' -f1)
  else got=$(shasum -a 256 "$2" | cut -d' ' -f1); fi
  if [ "$got" != "$1" ]; then
    echo "subset.sh: sha256 mismatch for $2: got $got, want $1" >&2
    exit 1
  fi
}

venv_dir=$(mktemp -d)
inter_dir=$(mktemp -d)
jbm_dir=$(mktemp -d)
work_dir=$(mktemp -d)

cat >"$work_dir/requirements.txt" <<'EOF'
fonttools==4.69.1 --hash=sha256:20e9dfac71694d9eeae48bb53c877bdf43b914794d69a769940728a1929cc835
brotli==1.2.1 \
  --hash=sha256:3975fb11f63e212b87a087e4a910187b522c6969a4989ca362d6f85f9dc36acd \
  --hash=sha256:de499e2492c8106a5e163d3cf5b6726e2797f9234cfbc6055fbb5f9d8f198f39 \
  --hash=sha256:875975f91870682cca4371260522ad3f22d636e845b5c5355c52bc045c0f75c8 \
  --hash=sha256:4b9dd0173ca5e01d1eb307d3c184fe8c09bdc168ede560889b1018d216d38c61 \
  --hash=sha256:9307679936e86d7773eadfa444a4a4ee80f6f45230e93379875f4a6897a09a2b \
  --hash=sha256:338856ae9ff63af4fc3dbbd6184a7276a6ae83df2243562e86e5ee5cf980cce7
EOF

"$py" -I -m venv "$venv_dir/venv"
vpy="$venv_dir/venv/bin/python"
"$vpy" -I -m pip install --isolated --no-input --quiet --disable-pip-version-check \
  --no-deps --require-hashes --only-binary :all: -r "$work_dir/requirements.txt"

curl -fsSL -o "$inter_dir/Inter-4.1.zip" "$inter_url"
sha256_check "$inter_zip_sha" "$inter_dir/Inter-4.1.zip"
unzip -q -j "$inter_dir/Inter-4.1.zip" InterVariable.ttf LICENSE.txt -d "$inter_dir"
sha256_check "$inter_ttf_sha" "$inter_dir/InterVariable.ttf"
sha256_check "$inter_lic_sha" "$inter_dir/LICENSE.txt"

curl -fsSL -o "$jbm_dir/JetBrainsMono-2.304.zip" "$jbm_url"
sha256_check "$jbm_zip_sha" "$jbm_dir/JetBrainsMono-2.304.zip"
unzip -q -j "$jbm_dir/JetBrainsMono-2.304.zip" 'fonts/variable/JetBrainsMono\[wght\].ttf' OFL.txt -d "$jbm_dir"
sha256_check "$jbm_ttf_sha" "$jbm_dir/JetBrainsMono[wght].ttf"
sha256_check "$jbm_lic_sha" "$jbm_dir/OFL.txt"

# Inter: pin opsz at its default, keep wght.
"$vpy" -I -m fontTools.varLib.instancer "$inter_dir/InterVariable.ttf" opsz=14 \
  -o "$work_dir/Inter-wght.ttf" -q

"$vpy" -I -m fontTools.subset "$work_dir/Inter-wght.ttf" \
  --unicodes="$inter_unicodes" --layout-features="$inter_features" \
  --flavor=woff2 --output-file="$work_dir/inter-latin-wght-normal.woff2"
"$vpy" -I -m fontTools.subset "$jbm_dir/JetBrainsMono[wght].ttf" \
  --unicodes="$jbm_unicodes" --layout-features="$jbm_features" \
  --flavor=woff2 --output-file="$work_dir/jetbrains-mono-latin-wght-normal.woff2"

sha256_check "$inter_out_sha" "$work_dir/inter-latin-wght-normal.woff2"
sha256_check "$jbm_out_sha" "$work_dir/jetbrains-mono-latin-wght-normal.woff2"

cp "$work_dir/inter-latin-wght-normal.woff2" "$work_dir/jetbrains-mono-latin-wght-normal.woff2" "$here/"
cp "$inter_dir/LICENSE.txt" "$here/LICENSE-Inter.txt"
cp "$jbm_dir/OFL.txt" "$here/LICENSE-JetBrainsMono.txt"

echo "subset.sh: wrote $here/inter-latin-wght-normal.woff2 and $here/jetbrains-mono-latin-wght-normal.woff2"

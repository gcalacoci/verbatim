#!/bin/sh
# Repo checks run by the pre-push hook. Grows with the code.
set -e
for f in $(git ls-files); do
  grep -Iq . "$f" || { echo "not text: $f"; exit 1; }
done
echo "ok: $(git ls-files | wc -l) files"
if [ -f package.json ]; then
  npm test
fi

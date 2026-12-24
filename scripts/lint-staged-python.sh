#!/usr/bin/env bash
# lint-staged supplies absolute filenames. Never rewrite other work in the pipeline.
set -euo pipefail
export PATH="$HOME/.local/bin:$PATH"
if (( $# == 0 )); then exit 0; fi
cd pipeline
uv run --locked ruff check --fix -- "$@"
uv run --locked ruff format -- "$@"

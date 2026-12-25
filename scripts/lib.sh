#!/usr/bin/env bash
# Loads shared script helpers.
_LIB_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/lib" && pwd)"
source "${_LIB_DIR}/common.sh"
source "${_LIB_DIR}/net.sh"
source "${_LIB_DIR}/docker.sh"

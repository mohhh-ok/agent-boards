#!/bin/sh
# Run by `prepare`. Installing the package elsewhere (bun install -g, a tarball,
# a production install without devDependencies) must not fail, so skip when this
# directory is not the top of a git work tree or lefthook is not installed.
# Inside a clone with lefthook present, a failing `lefthook install` stops the install.
top=$(git rev-parse --show-toplevel 2>/dev/null) || exit 0
[ "$top" = "$(pwd -P)" ] || exit 0
command -v lefthook >/dev/null 2>&1 || exit 0
exec lefthook install

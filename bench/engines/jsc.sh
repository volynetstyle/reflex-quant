#!/usr/bin/env bash
# Finds JavaScriptCore for a CI job and puts JSC (its shell) and ENGINE (its
# version) into the job's environment. macOS has the shell of the system's own
# Safari; Linux gets the build of WebKit's port maintainers through jsvu, pinned.
set -euo pipefail
if [ "$(uname)" = Darwin ]; then
  framework=/System/Library/Frameworks/JavaScriptCore.framework/Versions/Current
  jsc=$framework/Helpers/jsc
  version="JavaScriptCore $(/usr/libexec/PlistBuddy -c 'Print CFBundleVersion' "$framework/Resources/Info.plist"), macOS $(sw_vers -productVersion)"
else
  npx --yes jsvu@3.0.6 --os=linux64 javascriptcore@327978
  jsc=$HOME/.jsvu/bin/javascriptcore-327978
  version="JavaScriptCore 327978, Linux"
fi
"$jsc" -e 'print("runs")'
echo "$version: $jsc"
{ echo "JSC=$jsc"; echo "ENGINE=$version"; } >> "$GITHUB_ENV"

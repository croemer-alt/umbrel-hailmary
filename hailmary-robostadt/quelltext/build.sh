#!/bin/sh
# Baut die fertige App (eine einzige Datei server.js) nach ../app
# Voraussetzung: Node.js 20+, einmal "npm install" in diesem Ordner.
set -e
cd "$(dirname "$0")"
npx --yes esbuild@0.24 server.js --bundle --platform=node --target=node20 --legal-comments=none --outfile=../app/server.js
echo "Fertig: ../app/server.js"

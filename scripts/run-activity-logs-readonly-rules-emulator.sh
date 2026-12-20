#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
if ! command -v java >/dev/null 2>&1; then
  echo "Java is required for the Firestore Emulator."
  exit 2
fi
if ! test -d node_modules/@firebase/rules-unit-testing; then
  echo "Missing @firebase/rules-unit-testing. Install with:"
  echo "npm install --no-save --package-lock=false @firebase/rules-unit-testing"
  exit 2
fi
if ! test -f firestore.rules; then
  echo "SAFETY STOP: firestore.rules is missing."
  exit 2
fi
unset GOOGLE_APPLICATION_CREDENTIALS
export GCLOUD_PROJECT=demo-qc-activity-logs-readonly
export FIREBASE_PROJECT_ID=demo-qc-activity-logs-readonly
echo "Running append-only audit collection rules proof against LOCAL Firestore Emulator only."
npx --yes firebase-tools emulators:exec \
  --only firestore \
  --project demo-qc-activity-logs-readonly \
  --config firebase.activity-logs-readonly-emulator.json \
  "node scripts/test-activity-logs-readonly-rules-emulator.mjs"

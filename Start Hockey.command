#!/bin/sh
cd "$(dirname "$0")"
node launcher/run.ts || { echo "Press Enter to close"; read _; }

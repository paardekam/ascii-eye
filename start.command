#!/bin/bash
# Dubbelklik dit bestand in Finder om het oog te starten.
cd "$(dirname "$0")"
exec .venv/bin/python eye.py

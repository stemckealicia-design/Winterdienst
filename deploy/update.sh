#!/usr/bin/env bash
# Neueste Version sofort einspielen (Konsole). Normalweg: Freigabe in der App unter Einstellungen → Version.
# Gleicher Ablauf wie dort: Sicherung, Bauen, Funktionsprüfung, automatischer Rückfall.
exec bash /opt/winterdienst/deploy/update-agent.sh now

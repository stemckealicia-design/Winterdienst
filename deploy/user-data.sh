#!/bin/bash
# Winterdienst - Ersteinrichtung fuer Hetzner Cloud (Feld "Cloud config"), Ubuntu 24.04 oder 26.04.
# Bewusst ohne Einrueckungen: unempfindlich, wenn der Text ueber Smartphone oder Notizen-App kopiert wurde.
# NUR die Werte hinter dem = ersetzen (jede Stelle HIER-EINTRAGEN). Keine Leerzeichen, keine Anfuehrungszeichen.
cat > /root/winterdienst-settings.env <<'ENDE'
DOMAIN=HIER-EINTRAGEN
ADMIN_TOKEN=HIER-EINTRAGEN
HEALTHCHECK_PING_URL=HIER-EINTRAGEN
BACKUP_PING_URL=HIER-EINTRAGEN
BACKUP_S3_ENDPOINT=HIER-EINTRAGEN
BACKUP_S3_REGION=HIER-EINTRAGEN
BACKUP_S3_BUCKET=HIER-EINTRAGEN
BACKUP_S3_KEY_ID=HIER-EINTRAGEN
BACKUP_S3_SECRET=HIER-EINTRAGEN
ENDE
# Ab hier nichts aendern.
# Erklaerung der Werte: DOMAIN ohne https:// (z. B. name.duckdns.org); ADMIN_TOKEN mind. 16 Zeichen aus
# Buchstaben, Ziffern, Bindestrichen; zwei Ping-URLs von healthchecks.io (Winterdienst, Winterdienst Sicherung);
# Backblaze: Endpoint mit https://, Region (z. B. eu-central-003), Bucket, keyID, applicationKey.
S=/root/winterdienst-settings.env
LOG=/var/log/winterdienst-install.log
chmod 600 $S
exec >>$LOG 2>&1
echo "== Start $(date -Is)"
# Unsichtbare Zeichen entfernen (geschuetzte Leerzeichen, Windows-Zeilenenden, Leerzeichen am Rand)
sed -i 's/\xc2\xa0//g; s/\r$//; s/^[[:space:]]*//; s/[[:space:]]*$//; s/[[:space:]]*=[[:space:]]*/=/' $S
status_page() {
set +e
trap - ERR
D=/var/lib/winterdienst-status
mkdir -p $D
{ echo '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Einrichtung fehlgeschlagen</title><h2>Einrichtung fehlgeschlagen</h2><pre style="white-space:pre-wrap;font-size:13px">'
tail -n 80 $LOG | sed 's/&/\&amp;/g; s/</\&lt;/g; s/>/\&gt;/g'
echo '</pre>'; } > $D/index.html
grep -h '=' $S /opt/winterdienst/.env 2>/dev/null | grep -v '^#' | cut -d= -f2- | while IFS= read -r v; do
[ ${#v} -ge 6 ] && [ "$v" != HIER-EINTRAGEN ] && V=$(printf '%s' "$v" | sed 's/[][\.*^$|/&]/\\&/g') && sed -i "s|$V|***|g" $D/index.html
done
ufw allow 80/tcp >/dev/null 2>&1 || true
systemd-run --unit=winterdienst-status --property=Restart=always python3 -m http.server 80 --directory $D
}
trap 'echo "== Abbruch in Zeile $LINENO"; status_page' ERR
set -eE
echo "== Pakete"
export DEBIAN_FRONTEND=noninteractive
apt-get update
apt-get install -y docker.io docker-compose-v2 git curl cron unattended-upgrades ufw fail2ban
printf 'Unattended-Upgrade::Automatic-Reboot "true";\nUnattended-Upgrade::Automatic-Reboot-Time "13:10";\n' > /etc/apt/apt.conf.d/52winterdienst-upgrades
[ -d /etc/ssh/sshd_config.d ] && printf "PasswordAuthentication no\nKbdInteractiveAuthentication no\n" > /etc/ssh/sshd_config.d/90-winterdienst.conf || true
systemctl reload ssh || true
echo "== App laden"
rm -rf /opt/winterdienst
git clone https://github.com/stemckealicia-design/winterdienst.git /opt/winterdienst
echo "== Einrichtung"
bash /opt/winterdienst/deploy/install.sh
echo "== Fertig $(date -Is)"

# Malware check for applicant files

Applicant Brief checks every applicant file for malware before reading it, when a scanner is set up
(`convex/lib/recruiter/fileScan.ts`). The scanner is yours: ClamAV running on a machine you control. Files go
only there, and it keeps nothing.

## Run it

On any machine with Docker and a DNS name pointing at it:

```sh
cd scripts/file-scanner
printf 'DOMAIN=scan.example.com\nSCAN_TOKEN=%s\n' "$(openssl rand -hex 32)" > .env
docker compose up -d --build
```

The first start downloads ClamAV's signatures (a few minutes). `curl https://scan.example.com/healthz` answers
`{"ok":true}` once clamd is ready. Caddy gets the HTTPS certificate on its own.

## Connect Selestial

Set these on the Convex deployment (`npx convex env set ...`):

| Variable | Value |
|---|---|
| `FILE_SCAN_URL` | `https://scan.example.com/scan` (HTTPS only) |
| `FILE_SCAN_TOKEN` | the `SCAN_TOKEN` from `.env` |

From then on each file is checked when it is read:

- **Clean**: it is read, and its row says "Checked for malware".
- **Malware found**: it is never read or charged. An uploaded or Drive file is deleted. A file the applicant
  sent, or one attached in Chat, stays where it came from, and the brief can't open it.
- **The check fails** (scanner down, wrong token): it is not read. It waits as "Needs attention" with
  Try again.

Without the two variables nothing is scanned, and nothing in Selestial says a file was.

## Try it

The EICAR test file is harmless and every scanner reports it:

```sh
printf '%s' 'X5O!P%@AP[4\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*' > eicar.txt
curl -s -H "Authorization: Bearer $SCAN_TOKEN" --data-binary @eicar.txt https://scan.example.com/scan
# {"clean":false,"threats":["Eicar-Signature"]}
```

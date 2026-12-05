# Hosted D1 recovery
Use D1 Time Travel for the account's available retention window. Confirm the window in Cloudflare before trading. For independent logical copies, run the following daily from a trusted scheduler with a scoped Cloudflare credential. Store archives in private encrypted storage. Retain 30 daily and 12 month-end copies. Store the encryption key separately in a password manager or secret store. Limit access to authorised operators and record restore drills.

Set STICH_BACKUP_KEY to a base64-encoded random 32-byte key using the scheduler's secret configuration. Use a private encrypted workstation or runner for temporary plaintext exports. From the project directory:

    node scripts/hosted-backup.mjs export stich-bill-retail 2026-12-04.sbd1

For a quarterly rehearsal, create a fresh D1 named stich-restore-test-YYYYMMDD in a test account or isolated environment. Use a restore credential scoped to the test environment. Supply the same encryption key:

    node scripts/hosted-backup.mjs rehearse stich-restore-test-20261204 2026-12-04.sbd1

The tool checks authenticated encryption, local SQLite integrity, foreign keys, target emptiness and financial control totals. Review historical invoices, product photos and receipt attachments in a test Worker before approving recovery. Keep the archive private. For an incident, freeze business writes, select the recovery point, restore to a new database, reconcile totals and pending device bills, and obtain approval before any binding change. Production backup scheduling, retention policy and a remote recovery rehearsal require access to the Cloudflare account.

### Daily Windows schedule

On the machine that owns the schedule, provision a private encrypted destination outside the repository. Restrict it to the backup operator. Set STICH_BACKUP_DIR, STICH_BACKUP_DB, STICH_BACKUP_KEY, CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID for that operator using its protected environment. Use a read-only D1 export credential, keep the key outside the archive storage, and configure the storage provider's retention and failure alerts. In the checkout on that machine, register the daily job under the operator account:

```powershell
$action = New-ScheduledTaskAction -Execute (Get-Command node.exe).Source -Argument 'scripts/daily-backup.mjs' -WorkingDirectory (Get-Location).Path
$trigger = New-ScheduledTaskTrigger -Daily -At 2am
Register-ScheduledTask -TaskName StitchBillDailyBackup -Action $action -Trigger $trigger -Settings (New-ScheduledTaskSettingsSet -StartWhenAvailable)
```

Verify the task's logon settings, last result, archive creation and restore in the test environment. The time uses the runner's local clock. For a migration incident, stop writes, preserve the failed database, restore the last verified pre-migration backup to a separate database, reconcile financial totals and validate the matching application version before approving a binding change.

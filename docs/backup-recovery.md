# DigiShop local backup and recovery

The standalone owner panel at **More → Backups and recovery** creates encrypted `.dgbak` archives containing the `inventory-store` MongoDB database, uploaded images, and a sanitized configuration snapshot. Archives use AES-256-GCM encryption with a passphrase-based scrypt key derivation. The backup is decrypted and its manifest and file hashes are checked before it is reported as complete.

## One-time backup account setup

Use Windows PowerShell 5.1 under the Windows account that runs DigiShop. From the project root, run:

```powershell
.\scripts\Setup-DigiShopBackupUsers.ps1
```

The script asks for the MongoDB administrator identity and passwords interactively. It creates a database-scoped `read` account for dumps and a database-scoped `readWrite` account for restores. Existing accounts or protected credential files are refused; the script does not reset them. It stores each credential using current-user DPAPI under `%LOCALAPPDATA%\DigiShop\config` with a user-only file ACL. It does not print passwords or put them in child-process arguments. The script discovers `mongosh.exe` or accepts `-MongoShellPath`.

The backup page separately asks the owner to set a portable recovery passphrase. Keep a copy outside the computer. Windows DPAPI protection of the local copy does not transfer to a replacement computer.

## Routine use

Choose a local or removable/external backup folder, set a daily local time and retention count, and enable daily backups. Daily backups are attempted once per local calendar day while DigiShop is running; if the application starts after the selected time, it makes that day's attempt. The page reports the latest success or failure. A manual backup can be created at any time.

The destination directory is preserved on restore because its path belongs to a particular computer. The schedule and retention settings from the archive are restored; select the destination appropriate to the current computer afterward.

## Recovery on another computer

Install DigiShop and a compatible local single-node replica set first. Set up the backup and restore accounts on that database using the setup script, and save the portable recovery passphrase on the new computer only if desired. If the database is empty, complete the local first-owner setup to reach the owner panel. Upload the `.dgbak`, enter its portable passphrase, and type `RESTORE DigiShop DATA`. DigiShop verifies archive compatibility and integrity and creates a separate verified pre-restore backup before replacing the active database and images. Sign in with the owner account contained in the restored database after the application restarts.

The archive intentionally excludes MongoDB users, DPAPI credential files, Electron signing secrets, binaries, and machine-specific MongoDB configuration. These are provisioned for each computer rather than copied from the source computer. Never use the retired raw-dump helper scripts; they fail closed and direct the operator to the encrypted owner workflow.

## Operational limits

Daily backup execution depends on DigiShop being open. MongoDB backup tools must be installed or discoverable on the machine. A restore replaces active database collections and uploaded images after the owner confirmation; keep the generated pre-restore archive until the restored shop is checked. The retention policy keeps the newly verified archive even if older archives are damaged or have unusual timestamps.

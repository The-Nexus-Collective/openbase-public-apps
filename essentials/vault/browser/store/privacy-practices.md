# Vault for Chrome: privacy practices

What goes into the Privacy practices tab of the Chrome Web Store dashboard. The dashboard takes these in English only. The store description is in `<language>.txt` next to this file.

## Single purpose

Fill, save and copy the logins, one-time codes and passkeys a person keeps in their OpenBase.one Vault.

## Permission justifications

### storage
Keeps the connected workspaces, settings and the encrypted vault keys in local storage, and the unlocked keys only in session storage, which Chrome clears when the browser quits.

### idle
Locks Vault after the time without activity the person chose and when the screen locks.

### alarms
Runs the lock timer and clears a copied password from the clipboard after the chosen time.

### offscreen
Derives the key from the master password (Argon2id) outside the service worker, and writes and clears the clipboard, which a service worker cannot reach.

### identity
Connects a workspace: the person signs in to OpenBase.one in a Chrome sign-in window and allows Vault for Chrome to use Vault there.

### scripting
Fills the chosen login into the sign-in fields of the current tab when the person clicks Fill in the toolbar popup.

### activeTab
Reads the address of the current tab so the popup shows the logins for that site, and fills only that tab.

### clipboardWrite
Copies a password, username or one-time code when the person clicks Copy.

### clipboardRead
Checks that the clipboard still holds the value Vault copied before clearing it, so Vault never clears something the person copied later.

### nativeMessaging
Talks to Vault for Mac on the same computer, so one unlock opens Vault in both. Only Vault for Mac's own helper answers, and the person approves the browser once in Vault for Mac.

### Host permissions
Content scripts run on every http and https page because a sign-in form can be on any site: they find sign-in fields, show the Vault menu next to them, offer to save a new login and answer passkey requests. They never receive keys or other items than the one the person picks. Network access is only to openbase.one and its app runtime, where the encrypted vault lives.

### Remote code
No. All code ships in the package; the extension pages allow only `script-src 'self'`.

## Data usage

- Collected: authentication information (the OpenBase.one sign-in token for each connected workspace) and website content only in the sense that saved logins hold a site address, username, password, one-time code secret or passkey. They are encrypted in the browser before they leave it and are stored in the person's own workspace.
- Not collected: personal communications, location, web history, user activity, health or financial information.
- Certifications: data is not sold to third parties; not used or transferred for purposes unrelated to the single purpose; not used or transferred to determine creditworthiness or for lending.

## Privacy policy

https://openbase.one/en/privacy (section "Vault for Chrome")

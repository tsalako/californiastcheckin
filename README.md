# Google Wallet Codelab

## Overview

This project contains sample code used for the [Google Wallet codelab for Web](https://codelabs.developers.google.com/add-to-wallet-web). This codelab demonstrates how to perform the following tasks:

This repository contains the resources used in the
[Create passes on Android using the Google Wallet API](https://codelabs.developers.google.com/add-to-wallet-android)
codelab. This codelab demonstrates how to perform the following tasks:

1.  Create a new issuer account in development mode
1.  Create a service account for issuing passes
1.  Create a new Generic pass class
1.  Create a new pass object
1.  Create an "Add to Google Wallet" button to save a pass
1.  Display the button in your Web application

## Code Files

| Directory | Description |
|------------------------------------------|----------------------------------------------|
| [web/](./web/)                           | The sample app that you will customize       |
| [web_complete/](./web_complete/)         | The same sample app with all steps completed |

## Support

For any questions or issues, please submit an issue on this repository.

## Auto check-in safety

The automatic check-in switches (`AUTO_PASS_CREATION`, `AUTO_VISIT_RECORDING`,
`AUTO_CLICK_CREATION_LINKS`, and `AUTO_CLICK_RECORDING_LINKS`) can be limited to
links that include a shared token. Set `CHECKIN_AUTO_TOKEN` and write the NFC tag
with a URL like:

```text
https://your-domain.example/?checkin=<CHECKIN_AUTO_TOKEN>
```

When `CHECKIN_AUTO_TOKEN` is set, visits to `/` without the matching `checkin` or
`autoToken` query parameter do not show the check-in action buttons or run the
automatic flow. Server-side check-in endpoints also require the token, so a bare
homepage visit is not enough to create a pass, record a visit, or add companion
check-ins. The browser page strips the token from the visible URL after the
authorized page load and clears its in-memory copy after a successful pass
creation or visit recording.

To try to leave the browser after the wallet link opens, set
`CLOSE_AFTER_WALLET_REDIRECT=true`. Browsers may block scripted tab closing when
the tab was not opened by JavaScript, so this is a best-effort cleanup rather
than an access-control mechanism.

## Protected admin pages

Set `ADMIN_PASSWORD` to require a shared password before viewing or submitting
the dashboard, raffle, and retroactive visit pages:

```text
ADMIN_PASSWORD=choose-a-strong-password
```

`PROTECTED_PAGE_PASSWORD` is also accepted as a fallback. If neither variable is
set, `/dashboard`, `/raffle`, and `/retro` return a configuration error instead
of opening. When the password is required, those URLs show an in-page password
prompt and continue to the requested page after a successful login.

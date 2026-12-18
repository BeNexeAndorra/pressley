# BeNexe Pressley Pro (add-on)

Paid add-on for the free BeNexe Pressley plugin (slug `benexe-pressley`). GPL-2.0-or-later, like everything that runs
inside WordPress. Sold and updated outside WordPress.org (Freemius); it never replaces
the free plugin and it is never registered on the directory.

The plan behind it is `docs/market/2026-12-pro-plan.md` (all five pillars are built: dossier, policy
and bridge, operations and hub, site check, and the business jobs).

## How it attaches to the free plugin

| Free plugin provides | Pro uses it to |
|---|---|
| `PRESSLEY_API_VERSION` (integer, moves only when an add-on hook changes) | Refuse to start, with a notice, when Pressley is too old. Never a fatal or a refused activation. |
| `pressley_booted` action | Register everything, only when Pressley itself runs. |
| `pressley_change_applied`, `_proposed`, `_approved`, `_rejected`, `_undone` actions | Write the dossier entry into the change's `meta['dossier']`. |
| `pressley_requires_approval` filter | Hold the assistant's change to an item a person already approved. The filter can only switch approval **on**. |
| `pressley_retention_days` filter | Keep copies 90 days. The filter can only **lengthen** retention. |
| `pressley_authorize_tool` filter | Refuse calls from a read-only, ended or over-budget connection. Can only refuse. |
| `pressley_before_approve` filter | Wait for a second, different person on key pages. Can only stop an approval. |
| `pressley_tool_groups` filter | Add the menu, hours and price-import tools, and the site design tools (`theme-mods-get`, `theme-mods-update`, `widgets-list`, `widget-update`, `custom-css-get`, `custom-css-update`, `global-styles-get`, `global-styles-update`, in `includes/design/class-theme-tools.php`), as `pressley/*` abilities, with copies, approval and Undo. |
| `pressley_areas` filter | Make the Design area available on the Permissions screen for the design tools (the free plugin offers content, store and system only). |
| `pressley_assistant_capabilities` filter | Add `edit_theme_options` to the assistant's role for the design tools. The free plugin keeps the role at Editor level and removes anything in its never-list afterwards. |
| `pressley_foreign_ability_ran` action | Mark a connection that read visitors' text (hidden-instruction protection). |
| `pressley_foreign_ability_policy` filter | Add the owner's blocks and unreviewed abilities to Pressley's list. Only adds. |
| `pressley_tool_result` filter | Mask personal data in what other plugins' abilities return to the assistant. |
| `Request_Context::connection()` | Tell connections apart (`oauth:<grant>` or `key`). |

Pressley's safety features live in the free plugin and are never registered in Pro's
feature registry, so no licence state can switch them off.

## Licences

`Pressley\Pro\License` is the only place that asks what was bought. Providers sit
behind `License\Adapter`, and `License::adapter()` takes the first that applies:
Freemius, then a BeNexe licence key stored on the site, then wp-config.php.

- **Freemius** (`License\Freemius_Adapter`) — active when `vendor/freemius/start.php`
  (the SDK) and `config/freemius.php` (product ID and public key; copy
  `config/freemius-sample.php`) are both present. Plan names in the Freemius dashboard:
  Solo, Studio, Agency, Agency 200.
- **BeNexe licence key** (`License\Portal_Adapter`, client in `License\Portal`) — when a
  key (`PRSLY-XXXX-XXXX-XXXX-XXXX`) is stored. The owner pastes it in BeNexe Pressley → Pro →
  Licence and presses Activate; the screen then shows the plan, status, expiry, sites
  used, last check, and the *Check now* and *Deactivate on this site* buttons.
  - Server: `PRESSLEY_PRO_LICENSE_SERVER` if defined in wp-config.php, otherwise
    `https://portal.ne-xe.com`. Calls: `POST /api/v1/licenses/activate`
    (`key`, `site_url` = `home_url()`, `site_name`, `wp_version`, `plugin_version`),
    `/check` and `/deactivate` (`key`, `instance_id`), JSON, 15-second timeout.
  - Storage: option `pressley_pro_license` (not autoloaded) with the key, this site's
    `instance_id`, the last licence the server described, `last_checked`,
    `last_attempt` and `last_error`. Plan, status and expiry are read from it, so a
    normal page load never calls the server.
  - WP-Cron event `pressley_pro_license_check` re-checks once a day; it is scheduled on
    activation, put back on `init` if missing, and cleared on deactivation of the key or
    the add-on and on uninstall.
  - Only a definite answer changes the state: revoked, or a key or activation the server
    no longer knows, means no licence; expired means expired. A licence the server
    called active also counts as expired from the day after its `expires_at` (UTC).
    When the server cannot be reached the last known state stays in force, and after
    7 days without an answer the licence screen shows a warning.
  - Updates (`License\Updater`): with a key stored, WordPress's own update check also
    asks `POST /api/v1/updates/check` (`key`, `instance_id`, `slug`, `version`; 5-second
    timeout). The answer is cached 12 hours in the site transient
    `pressley_pro_update_info` (1 hour when the server cannot be reached), cleared when a
    key is activated or deactivated. It feeds `pre_set_site_transient_update_plugins`
    and the *View details* window (`plugins_api`). Without an active licence the server
    sends no `download_url`, so WordPress shows the new version with "Automatic update
    is unavailable". The signed download address is asked for again when the update
    starts (`upgrader_package_options`), since the cached one may have expired.
  - Uninstalling removes the option, the event and the update cache; it does not free the site on the
    server (use *Deactivate on this site* first, or remove the site from the account).
- **wp-config.php** (`License\Constant_Adapter`) — for development and BeNexe's own
  sites, when no SDK is installed:

  ```php
  define( 'PRESSLEY_PRO_PLAN', 'studio' );        // solo, studio, agency, agency200
  define( 'PRESSLEY_PRO_EXPIRED', '2026-12-01' ); // optional: try the expired state
  ```

Features and the lowest plan that includes them are in `includes/class-features.php`.
An expired licence stops new behaviour; what was recorded stays readable and can be
exported for 30 days (`License::GRACE_DAYS`).

## Working on it

```sh
npm run playground:pro   # WordPress with Pressley + Pro (Studio licence) at http://127.0.0.1:9430
npm run e2e:pro          # end-to-end tests against it, in another terminal
npm run i18n:pro         # translations: tools/i18n/translations-pro/{ca,es_ES,fr_FR}.json → languages/
npm run release:pro      # release/pressley-pro-<version>.zip
```

Pro and Pressley share `MAJOR.MINOR` and move together at every release; the build
refuses mismatched versions. The text domain is `pressley-pro`; the add-on ships its
own `.mo` files because language packs from translate.wordpress.org never reach a
plugin that is not on the directory. No string mixes the two text domains.

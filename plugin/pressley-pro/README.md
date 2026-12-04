# Pressley Pro (add-on)

Paid add-on for the free Pressley plugin. GPL-2.0-or-later, like everything that runs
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
| `pressley_tool_groups` filter | Add the menu, hours and price-import tools as `pressley/*` abilities, with copies, approval and Undo. |
| `pressley_foreign_ability_ran` action | Mark a connection that read visitors' text (hidden-instruction protection). |
| `pressley_foreign_ability_policy` filter | Add the owner's blocks and unreviewed abilities to Pressley's list. Only adds. |
| `pressley_tool_result` filter | Mask personal data in what other plugins' abilities return to the assistant. |
| `Request_Context::connection()` | Tell connections apart (`oauth:<grant>` or `key`). |

Pressley's safety features live in the free plugin and are never registered in Pro's
feature registry, so no licence state can switch them off.

## Licences

`Pressley\Pro\License` is the only place that asks what was bought. Providers sit
behind `License\Adapter`:

- **Freemius** (`License\Freemius_Adapter`) — active when `vendor/freemius/start.php`
  (the SDK) and `config/freemius.php` (product ID and public key; copy
  `config/freemius-sample.php`) are both present. Plan names in the Freemius dashboard:
  Solo, Studio, Agency, Agency 200.
- **wp-config.php** (`License\Constant_Adapter`) — for development and Nexe's own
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

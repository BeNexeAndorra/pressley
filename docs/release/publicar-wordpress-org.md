# Publicar Pressley a WordPress.org (i preparar la venda de la Pro)

Estat a 4 de desembre de 2026, versió 0.4.0.

## Què està fet

- **Zip del directori:** `npm run release` → `release/pressley-0.4.0.zip`. El script comprova que la versió coincideix a la capçalera, a `PRESSLEY_VERSION` i al `Stable tag`, que no hi ha capçalera `Update URI` i que no hi ha arxius comprimits ni executables (per això ja no porta l'extensió `.mcpb`).
- **`readme.txt`** en format WordPress.org: `Tested up to: 7.1`, `Stable tag: 0.4.0`, què serà sempre gratuït, pregunta "Hi ha versió de pagament?", canal de seguretat, registre de canvis i avís d'actualització.
- **Recursos del directori** a `.wordpress-org/`: `icon.svg`, `icon-128x128.png`, `icon-256x256.png`, `banner-772x250.png`, `banner-1544x500.png` i `screenshot-1.png`…`screenshot-6.png` (les llegendes són a `== Screenshots ==` del readme). Es tornen a generar amb `npm run wporg:assets`.
- **`SECURITY.md`** amb el canal privat (Patchstack mVDP).
- **CI:** Plugin Check (categoria *Plugin repo*) sobre la carpeta exacta que es publica, a cada push i PR.
- **Desplegament:** `.github/workflows/wporg-deploy.yml` publica a l'SVN de WordPress.org quan es puja una etiqueta `v*` (comprova que l'etiqueta coincideix amb la versió i torna a passar Plugin Check abans).
- **Slug `pressley`:** lliure al directori (comprovat el 4/12/2026 a l'API de WordPress.org).
- **Proves:** les 46 proves de punta a punta del nucli passen amb els canvis de la 0.4.0.

## Què has de fer tu, en aquest ordre

1. **Prova la 0.4.0 a ne-xe.com.** Extensions → Afegeix → Puja `pressley-0.4.0.zip` → *Substitueix l'actual per la pujada*. No ha de canviar res de com funciona.
2. **Usuari de WordPress.org.** Al `readme.txt`, `Contributors:` diu `nexeandorra`, que és inventat. Posa-hi el teu usuari real de wordpress.org (el compte que serà propietari del plugin). També al `readme.txt` de la Pro.
3. **Patchstack mVDP.** Dona d'alta dues entrades, *Pressley* i *Pressley Pro* (Patchstack ho demana separat quan hi ha versió gratuïta i de pagament). El `readme.txt` i el `SECURITY.md` ja enllacen `patchstack.com/database/vdp/pressley`; si l'adreça que et donen és una altra, canvia-la als dos llocs.
4. **Envia el plugin** a <https://wordpress.org/plugins/developers/add/> amb `pressley-0.4.0.zip`. Compta 14 dies laborables més les rondes de preguntes; amb un plugin que crea un usuari i emet tokens OAuth, compta almenys una ronda. Respostes preparades a sota.
5. **Quan l'aprovin:** a GitHub → Settings → Secrets → Actions, crea `SVN_USERNAME` i `SVN_PASSWORD` (la contrasenya SVN del perfil de wordpress.org, no la d'entrar). Després, des del teu ordinador: `git tag v0.4.0 && git push origin v0.4.0`. El workflow publica el codi i els recursos.
6. **WordPress 7.2:** quan surti i l'hagis provat a ne-xe.com, canvia `Tested up to: 7.2` al readme i publica-ho com una 0.4.1 (versió a `pressley.php`, `PRESSLEY_VERSION` i `Stable tag`, i etiqueta `v0.4.1`). El directori llegeix el readme de l'etiqueta estable, així que canviar-lo només a `trunk` no n'hi ha prou.
7. **Repositori públic o no.** Plugin Check i el desplegament funcionen amb el repositori privat. Si l'obres, abans treu `apps/portal` (propietari) i `docs/market` (preus i estratègia).

## Respostes preparades per als revisors

- **"El plugin crea un usuari."** Es crea un usuari amb un rol propi basat en Editor, sense `unfiltered_html` ni gestió d'extensions, temes o usuaris, que no pot entrar al tauler. Existeix perquè l'assistent no actuï mai com a administrador. Només el crea un administrador, des de Pressley → Connexió, i s'elimina en desinstal·lar.
- **"Emet tokens OAuth."** És el servidor d'autorització de l'estàndard MCP: descobriment RFC 9728/8414, registre dinàmic de clients limitat per IP, PKCE S256 obligatori, rotació de refresh tokens amb detecció de reutilització, revocació. Els tokens es guarden amb hash. La pantalla d'autorització només la veuen administradors.
- **"Parla amb servidors externs?"** No. El plugin no fa cap petició sortint excepte la generació d'imatges, que només funciona si el propietari hi posa la seva pròpia clau d'API i ho activa.
- **"Hi ha versió de pagament?"** Sí, un complement separat que no es distribueix pel directori i no desbloqueja res del plugin gratuït (directrius 5 i 9).

## Pressley Pro: què falta per poder-la vendre

El codi de la Pro 0.4.0 és a `plugin/pressley-pro` i el zip es fa amb `npm run release:pro`. Avui llegeix la llicència de `wp-config.php` (`define( 'PRESSLEY_PRO_PLAN', 'studio' );`), que serveix per provar-la a ne-xe.com.

1. **Compte de Freemius** com a venedor andorrà, producte *Pressley Pro* (slug `pressley-pro`), plans **Solo, Studio, Agency, Agency 200** (els noms han de ser exactament aquests).
2. **Preguntar a Freemius**, abans de configurar res: la comissió exacta de passarel·la, i quin dels seus dos documents descriu el que passa quan caduca una llicència ("blocks all premium features" o l'ajust "keep features"). La Pro ja està feta perquè això no afecti la seguretat, però el missatge de la pàgina de preus en depèn.
3. **Integrar l'SDK:** `composer require freemius/wordpress-sdk` dins `plugin/pressley-pro` (queda a `vendor/freemius`), copiar `config/freemius-sample.php` a `config/freemius.php` amb l'ID i la clau pública, i tornar a fer el zip. A partir d'aquí la Pro llegeix la llicència de Freemius sola.
4. **Decidir els preus** (proposta del pla: Solo 99 €/any, Studio 249 €, Agency 599 €, Agency 200 1.190 €, amb el mensual al costat).

### Què fa la Pro 0.4.0

- **Expedient:** per cada canvi, qui l'ha fet (assistent o persona), amb quina aplicació i model, qui ho va demanar, si ha creat o modificat l'element, qui l'ha aprovat o rebutjat amb el seu rol, i si un assistent hi ha tornat després d'aprovar-lo. Exportació CSV, informe mensual per al client en 4 llengües (amb marca de l'agència a Studio+), còpies 90 dies.
- **Política per connexió:** només lectura / tot a revisió / habitual, data de fi (24 h, 7 o 30 dies) i límit de canvis diari.
- **Hores de silenci**, **protecció contra instruccions amagades** (30 min d'aprovació obligatòria després de llegir text de visitants), **dues persones** per aprovar la pàgina d'inici i les que triïs, **bloqueig d'elements aprovats**.
- **Altres extensions:** bloqueja habilitats d'altres plugins; les noves després d'una actualització queden bloquejades fins que les revises.
- **Punts de restauració** amb "torna a aquest punt", **aprovació per enllaç de correu** per a clients sense compte, **centre (hub)** per a agències amb tots els webs en una pantalla i **plantilles de política** (Agency).
- **Revisió del web** després de cada actualització, amb correu i avís si una pàgina clau es trenca.
- **Feines de negoci:** carta des de foto/PDF amb diff (`[pressley_menu]`), horaris en un sol lloc amb excepcions que caduquen i dades per a Google (`[pressley_hours]`, `[pressley_open_now]`, `[pressley_hours_notice]`), i preus des d'un full de càlcul amb simulació prèvia i un sol Desfés.
- **Proves:** 18 de la Pro i 46 del nucli, totes passen.

### Què queda fora (decisió del pla)

Portal allotjat per a agències, exportació signada amb cadena de hashes i targetes de suggeriments: només si hi ha demanda. La "resolució de connexió com a servei" és un compromís de suport, no codi.

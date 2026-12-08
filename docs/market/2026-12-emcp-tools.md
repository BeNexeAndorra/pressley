# Fitxa de competidor: EMCP Tools (msrbuilds/elementor-mcp)

Data de la recerca: 8 de desembre de 2026. Les xifres són les que publicaven el repositori
i la documentació aquell dia.

## Qui és

Plugin de WordPress que converteix el lloc en un servidor MCP, perquè Claude, Cursor o
qualsevol client MCP hi construeixi pàgines d'Elementor, escrigui contingut, gestioni
plugins i usuaris i faci auditories de rendiment i seguretat. És el mateix encaix que
Pressley, amb molta més superfície.

| | |
|---|---|
| Repositori | github.com/msrbuilds/elementor-mcp |
| Web i documentació | emcptools.com, emcp.msrbuilds.com/docs |
| Versió | 3.19.x (desembre 2026) |
| Llicència | GPL-2.0-or-later |
| Requisits | WordPress 6.9+, PHP 8.1+ |
| Eines | 249 gratuïtes, 606 amb la Pro (327 de Pro) |
| Tracció | 775 estrelles, 164 bifurcacions, 1.636 commits a `main` |
| Distribució | Només GitHub Releases. **No és al directori de WordPress.org** |
| Arquitectura | Corre sobre el WordPress MCP Adapter, que porta inclòs. Endpoint a `/wp-json/mcp/emcp-tools-server` |
| Model de negoci | Gratuït + Pro, amb pàgina de preus pròpia i codi de descompte |

## Què cobreix

Constructors: Elementor (3.20+, i 4.0+ per als elements atòmics), Bricks, Divi 5,
Beaver Builder i Gutenberg, amb paquets de blocs independents (Spectra, Kadence,
GenerateBlocks, Blocksy, Otter). Integracions amb ACF, Meta Box, WooCommerce i diversos
plugins de SEO i formularis, que només es registren quan el plugin corresponent és actiu.
La Pro hi afegeix una integració GSAP i una biblioteca de 100 prompts.

Seguretat: les eines d'escriptura i les destructives venen desactivades, cada eina fa una
comprovació de capacitat de WordPress i les operacions destructives demanen `confirm: true`.

## Per què no s'hi incorpora codi

La llicència no és l'obstacle: és GPL-2.0-or-later, igual que Pressley, i es podria
reutilitzar mantenint la GPL, els avisos de copyright i constància dels canvis. Els motius
són altres.

1. **La capa d'eines s'està convertint en mercaderia.** Elementor va incorporar el seu MCP
   oficial a la 4.3.0 el 22 de setembre de 2026, i EMCP ha hagut d'adaptar-s'hi per
   conviure-hi al mateix lloc. És el mateix patró que l'OAuth i les abilities del nucli.
2. **La cursa pel nombre d'eines està perduda** i el pla de la Pro ja la descarta: Pressley
   competeix pel que passa després d'autenticar (expedient, política, aprovacions), no pel
   catàleg.
3. **WordPress.org.** Arribar a revisió amb un bloc d'eines d'un altre plugin toca de ple la
   directriu 18 (diferenciació real) i obliga a declarar codi de tercers per la 8. Que ells
   es distribueixin només per GitHub no és casualitat: un plugin gratuït amb 327 eines
   reservades a la Pro a dins és *trialware*.
4. **No encaixa tècnicament.** Ells van sobre el MCP Adapter; Pressley té endpoint i
   servidor OAuth propis. No seria enganxar codi, seria portar-lo.

## El forat que queda obert

L'MCP propi d'Elementor només edita pàgines fetes amb els elements Atòmics (V4). Les
pàgines de widgets clàssics, que són la majoria del parc instal·lat, en queden fora. Les
eines d'Elementor de Pressley ja hi treballen. És aquí on té sentit afinar.

## Conductes a copiar (no codi)

- **Refusar una escriptura sobre una pàgina que algú té oberta a l'editor d'Elementor amb
  canvis sense desar**, i avisar l'editor obert quan una escriptura sí que passa. Evita
  trepitjar la feina d'una persona i encaixa amb la línia de Pressley.
- **Detectar si l'MCP d'Elementor està actiu** i conviure-hi en lloc de duplicar-lo.

## Com queda davant de Pressley

| | Nexe Pressley | EMCP Tools |
|---|---|---|
| Nombre d'eines | Desenes | Centenars |
| Constructors coberts | Elementor i Gutenberg | Cinc, més paquets de blocs |
| Expedient d'aprovació amb rol i edició després d'aprovar | Sí | No |
| Política per connexió, hores de silenci, dues persones | Sí | No |
| Usuari de privilegi baix creat automàticament | Sí | No (capacitats de l'usuari autenticat) |
| Servidor OAuth propi dins el plugin | Sí | Sobre el MCP Adapter |
| Al directori de WordPress.org | En revisió | No |
| Català, castellà i francès | Sí | No |
| Tracció | Cap encara | 775 estrelles |

## Fonts

- github.com/msrbuilds/elementor-mcp (README i pàgina del repositori)
- emcptools.com/changelog i les notes de les versions 3.16.1 a 3.19.1
- emcp.msrbuilds.com/docs
- Elementor, discussió 37152 del seu GitHub (beta de la 4.3) i notes de la 4.3.0

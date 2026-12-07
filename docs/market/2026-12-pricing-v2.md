# Nexe Pressley Pro: preus v2

Data de la recerca: 5 de desembre de 2026. Preus sense IVA, en la moneda que publica cada venedor (majoritàriament USD, sense convertir). Substitueix la taula de preus de `2026-12-pro-plan.md` §5; la resta d'aquell document continua vigent.

## 1. Conclusió

- L'escala actual (99 / 249 / 599 / 1.190 €) és cara contra el mercat d'avui: Solo costa més que Royal MCP per 3 llocs (89 USD) i més del doble que GripMCP o EMCP; Studio costa més que MainWP Pro amb llocs il·limitats (149 USD).
- Els preus de la categoria MCP baixen: GripMCP ha passat de 59/149/349 USD (novembre) a 39/149/249 USD (desembre) [7][17].
- Proposta: **49 / 119 / 249 / 349 € l'any** per a 5 / 25 / 100 / 200 llocs. A igual nombre de llocs, Nexe Pressley Pro queda per sota de tots els competidors directes llevat de GripMCP Creator i EMCP Business/Agency.
- Preu baix vol dir que cal unes tres vegades més llicències per ingressar el mateix. Només té sentit si l'objectiu de l'any u és l'adopció i la captació de clients per als plans de manteniment de Nexe, no els ingressos del plugin.
- Cobrament: Freemius des del primer dia. Res de Stripe, perquè no opera a Andorra [16]. Les claus manuals, només per a una beta tancada.

## 2. Competidors directes: plugins MCP / IA per a WordPress

| Producte | Plans i preu | Llocs | Facturació | Seguretat del preu | Font |
|---|---|---|---|---|---|
| Royal MCP Pro (Royally) | Solo 89 · Freelancer 249 · Studio 390 · Agency 790 USD | 3 · 10 · 50 · 250 | Anual; mensual "des de 9 USD" (només Solo publicat) | Pàgina del venedor, vigent | [1] |
| Royal MCP Pro (fundadors, set. 2026) | 79 USD (1 lloc); agència 500–750 USD (100 llocs) | 1 / 100 | Anual | Oferta tancada; ara la pàgina mostra Royally | [2] |
| GripMCP | Explorer 0 · Creator 39 · Operator 149 · Fleet 249 USD | il·limitat · 5 · 25 · 50 | Anual (el commutador mensual no mostra preus) | Vigent; abaixat des de novembre | [7] |
| EMCP Tools (Elementor) | Free · Starter 39,99 · Pro 79,99 · Business 119,99 · Agency 149,99 USD | 3 · 10 · 100 · il·limitat | Anual; lifetime existent, sense preu publicat | Vigent | [6] |
| AI Engine Pro (Meow Apps) | 59 · 79 · 149 USD/any; lifetime 299 · 449 · 599 · 799 USD | 1 · 5 · 20; lifetime 5 · 20 · 500 · 2.500 | Anual o lifetime | Vigent (pàgina del venedor) | [3] |
| miniOrange Secure MCP | Free 100 crides/dia · Pro 74 · Business 149 · Enterprise 299 USD/any | No indicat (per volum de crides) | Anual; recàrrega 10 USD/1.000 crides | Preus "rebaixats" (llista 99/199/399); vigència de la rebaixa no indicada | [4] |
| WPVibe (Vibe AI) | Free · Pro 99 · Power 299 · Agency 599 · Scale 899 USD/any | Sense límit (límit de crides diàries: 500 a 10.000) | Anual | Vigent | [5] |
| Elementor (MCP inclòs) | Essential 60 · Advanced Solo 76 · Advanced 92 · Expert 159 USD/any | 1 · 1 · 3 · 25 | Anual | Vigent; l'MCP ve amb el constructor | [8] |
| WP Remote | Essential 19,99 · Premium 49,99 · Advanced 149,99 USD per lloc i any | per lloc | Anual | Vigent; "MCP server (beta)" inclòs | [9] |
| Easy MCP AI, Cowboy MCP, WSP MCP, Agent Abilities, MCP Adapter | Gratuïts, sense pla de pagament | — | — | Segons `2026-11-competition-and-pricing.md`; no s'ha tornat a comprovar | — |

No s'ha pogut verificar: el preu actual de Novamira (la pàgina de preus retorna error) ni la llista de lifetime d'EMCP.

## 3. Eines de gestió d'agència (l'àncora de l'agència)

| Producte | Plans i preu | Llocs | Facturació | Seguretat del preu | Font |
|---|---|---|---|---|---|
| MainWP Pro | 149 USD/any (llista 199, cupó bf2026) · 29 USD/mes · 599 USD lifetime | Il·limitats | Anual, mensual o lifetime | El 149 és una rebaixa sense data de fi; el preu normal és 199 | [10] |
| ManageWP | Gratuït; complements a 1–2 USD per lloc i mes; paquets de fins a 100 llocs; tot inclòs 150 USD/mes | per lloc o per paquet | Mensual | Vigent; la lectura del preu per paquet és interpretació meva | [11] |
| WP Umbrella | 1,99 € per lloc i mes (10 llocs 19,90 €, 100 llocs 199 €); -10 % si es prepaga un any | per lloc | Mensual | Vigent; la rebaixa de Black Friday ja ha acabat | [12] |
| InfiniteWP | Starter 147 · Developer 247 · Freelancer 347 · Agency 447 · Enterprise 647 USD/any | 10 · 20 · 50 · il·limitat · il·limitat | Anual | La pàgina mostra dos jocs de preus; no tinc clar quin és el vigent | [13] |
| WPMU DEV (inclou The Hub) | Basic 50 · Standard 75 · Plus 100 USD/any; Premium Pro (agència) 990 USD/any (495 el primer any) | 1 · 3 · 10 · il·limitats | Anual | Dubtós: la mateixa pàgina també mostra 250 USD per a Premium Pro | [14] |

Lectura: l'agència ja paga 150–450 USD l'any per gestionar llocs il·limitats. Nexe Pressley Pro és un complement d'aquestes eines, no un substitut, i per tant el pla Agency s'ha de quedar per sota de MainWP Pro a preu normal (199 USD).

## 4. Nova escala proposada

Es mantenen els identificadors `solo`, `studio`, `agency` i `agency200`. El codi no fixa els límits de llocs (els porta el pla de Freemius), així que canviar-los no toca el codi. Les funcions de cada pla queden com a `includes/class-features.php`.

| Id | Nom | Llocs | €/mes | €/any | €/lloc i any | Fundador (-30 %, anual) |
|---|---|---|---|---|---|---|
| — | Free | il·limitats | 0 | 0 | 0 | — |
| `solo` | Solo | 5 | 5,90 | 49 | 9,80 | 34 |
| `studio` | Studio | 25 | 12,90 | 119 | 4,76 | 83 |
| `agency` | Agency | 100 | 24,90 | 249 | 2,49 | 174 |
| `agency200` | Agency 200 | 200 | 34,90 | 349 | 1,75 | 244 |

Per què aquests números:

- **Solo, 49 € per 5 llocs.** Iguala GripMCP Creator i EMCP Starter (39–40 USD), però cobrint 5 llocs en comptes de 3. Queda per sota de Royal Solo (89 USD per 3) i AI Engine (79 USD per 5). Passar de 3 a 5 llocs cobreix el freelance típic, que és qui més dubta entre Free i Pro.
- **Studio, 119 € per 25 llocs.** Per sota de GripMCP Operator (149 USD per 25), Royal Freelancer (249 USD per 10) i MainWP Pro. És el pla que s'empeny (hub, marca blanca, operacions massives, punts de restauració).
- **Agency, 249 € per 100 llocs.** La meitat de Royal Studio (390 USD per 50) i per sota d'InfiniteWP Agency. Més car que EMCP Business (119,99 USD per 100), però EMCP només cobreix Elementor i no té expedient ni polítiques.
- **Agency 200, 349 € per 200 llocs.** Menys de la meitat de Royal Agency (790 USD per 250). Per sobre de 200 llocs, pressupost a mida.
- **Mensual.** L'anual surt a uns 10 mesos (Studio i superiors). El Solo mensual es fixa a 5,90 € i no a 4,90 € perquè la part fixa de Freemius (0,50 USD) més la passarel·la es menja prop d'un 25 % d'un cobrament de 4,90 € [15]. Es manté el mensual visible perquè treure'l va fer caure les altes un 54–61 % en l'experiment de Freemius citat a `2026-12-pro-plan.md`.
- **Llançament, preu "Fundador".** -30 % només en anual, per a les primeres 200 llicències o fins al 31-03-2027 (el que arribi abans). El preu queda blocat mentre la renovació estigui activa. Es manté la garantia de 30 dies i la prova de 14 dies a Studio i Agency.
- **Lifetime: no.** Les àncores del mercat (AI Engine 299 USD, MainWP 599 USD amb llocs il·limitats) estan massa baixes per finançar anys de manteniment mentre WordPress 7.3 absorbeix OAuth i abilities. Es pot revisar als 12 mesos amb un cupo limitat (com a màxim 100 unitats i ≥4 vegades l'anual).

Conversió contra ingressos: el preu baix redueix la fricció (Solo a 49 € no necessita aprovació de ningú i és per sota de qualsevol pla de manteniment mensual), però l'ingrés mitjà per llicència baixa de 194 € a uns 95 € de llista, i a uns 66 € amb el preu de fundador.

## 5. Escenari de l'any u

Hipòtesis: mescla del 60 % Solo, 28 % Studio, 10 % Agency i 2 % Agency 200, és a dir 94,6 € de llista per llicència. Gairebé tot l'any u es ven a preu de fundador (66 €). Freemius s'emporta un 6,1 % més 0,50 USD; la passarel·la, suposada en un 3 % més 0,30 €; devolucions del 9 % (Barn2). Net d'uns **54 € per llicència**. L'escala anterior donava 165 € nets.

| Escenari | Instal·lacions actives | Conversió a pagament | Llicències | Ingrés net any u | Llicències que caldrien amb l'escala anterior per ingressar el mateix |
|---|---|---|---|---|---|
| Conservador | 2.000 | 1,5 % | 30 | ~1.600 € | 10 |
| Base | 5.000 | 2,5 % | 125 | ~6.750 € | 41 (0,8 % de conversió) |
| Optimista | 10.000 | 3,5 % | 350 | ~18.900 € | 115 |

L'escala barata guanya en ingressos només si la conversió es multiplica per més de tres respecte de l'anterior. No hi ha cap dada que ho garanteixi; la referència de Freemius és d'un 2,1 % de conversió en freemium. On sí que guanya és en el nombre d'agències dins del producte. Cada llicència Studio o Agency és un contacte qualificat per als plans de cura de Nexe (45–95 € per lloc i mes), i un sol client d'aquests val més que deu llicències Solo. A l'any dos, les renovacions dels fundadors es queden al preu blocat; els clients nous paguen la llista.

## 6. Llicències manuals o Freemius

- **No es recomana llançar amb claus manuals com a canal de venda.** Venent directament, Nexe hauria de cobrar ella mateixa i liquidar l'IVA de les vendes a consumidors de la UE. Stripe no és disponible a Andorra [16], i el `Constant_Adapter` actual és un `define` a `wp-config.php`, no un sistema de claus.
- **Freemius des del primer dia.** L'adaptador ja està fet (`License\Freemius_Adapter`). És merchant of record, cobra i liquida l'IVA, no té quota mensual [15] i és l'única plataforma confirmada amb pagaments a Andorra (`2026-12-roadmap-free-pro.md`). Cost: 6,1 % + 0,50 USD + passarel·la.
- **Claus manuals només per a una beta tancada** de 10–20 agències abans del llançament: el `define` per als llocs propis, o llicències gratuïtes o cupons del 100 % creats a Freemius (cal comprovar com es fa al tauler). D'aquesta manera no hi haurà cap migració de clients després.
- **Stripe, Paddle o Dodo, no.** Stripe no opera a Andorra. Paddle i Dodo no tenen SDK de llicències ni d'actualitzacions per a WordPress, cosa que obligaria a refer el que Freemius ja dona.

## Fonts

Totes consultades el 5-12-2026, llevat que s'indiqui una altra data.

1. Royal MCP Pro / Royally: https://royalplugins.com/royal-mcp-pro/
2. WP Mayor, preus de fundador de Royal MCP Pro (9-9-2026): https://wpmayor.com/royal-mcp-pro-founding-member-pricing/
3. AI Engine Pro: https://meowapps.com/products/ai-engine-pro/
4. miniOrange MCP Server: https://plugins.miniorange.com/wordpress-pricing
5. WPVibe: https://mcp.wpvibe.ai/pricing
6. EMCP Tools: https://emcptools.com/
7. GripMCP: https://gripmcp.com/pricing
8. Elementor: https://elementor.com/pricing.md
9. WP Remote: https://wpremote.com/pricing/
10. MainWP: https://mainwp.com/pricing/
11. ManageWP: https://managewp.com/pricing
12. WP Umbrella: https://wp-umbrella.com/pricing
13. InfiniteWP: https://new.infinitewp.com/pricing/
14. WPMU DEV: https://wpmudev.com/pricing/
15. Freemius, tarifes: https://freemius.com/pricing/
16. Stripe, països admesos: https://stripe.com/global
17. Preus anteriors de GripMCP (59/149/349 USD): `docs/market/2026-11-competition-and-pricing.md`, font [39]

# Modello Dati — Database Common

> Collection di identità, tenancy e sicurezza nel database `<DB_NAME_PREFIX><APP_ENV>_common` (`doc/Architecture.md` §3).
> I campi sono il punto di partenza: si confermano nel passo che implementa ogni collection. I domini operativi (catalogo, vendite…) si documentano quando vengono affrontati.

Convenzioni: nomi in camelCase inglese; date `Date` in UTC; riferimenti `ObjectId`; `createdAt`/`updatedAt` su ogni documento; cancellazione logica con `deletedAt` dove serve conservare lo storico. Campi segreti (hash) mai restituiti dalle API.

## groups — tenant (collection legacy condivisa, D-03)
Realizzata (passi 4B e 4B-bis) come **lettura e scrittura compatibile con il legacy**: il documento resta nel formato legacy e la traduzione nel modello di dominio avviene nel repository (`backend/src/modules/groups/`). In produzione 1271 gruppi (2026-11-06). Il modello è completo: tutti i campi della scheda del gruppo sono visibili e modificabili (D-26, D-29).
| Campo legacy | Dominio | Note |
|---|---|---|
| `_id` | `id` | ObjectId; anche suffisso del nome del database del gruppo |
| `name`, `description` | `name`, `description` | |
| `dealerId` | `dealerId` | `_id` dell'utente D (D-09) |
| `status` (booleano) | `status` (`active`/`suspended`) | `active` solo se `true`; sospeso ⇒ tutte le credenziali del gruppo rifiutate |
| `trash` | `trashed` | solo `true` vale cestino |
| `trashDate` | `trashedAt` | data del cestino (BSON `Date`), scritta con `trash: true` e tolta al ripristino; assente nei documenti cestinati dal legacy; solo informativa (passo P2) |
| `demo` | `demo` | |
| `settings.<feature>` | `features.<feature>` | 15 flag booleani (`cash`, `rooms`, `ordering`, `warehouse`, `tobaccosGamesMonopoly`, `productsVariants`, `services`, `appointments`, `customersApp`, `media`, `email`, `scales`, `delivery`, `autoDepartments`, `advancedProducts`); assente o non booleano ⇒ `false` |
| `settings.languages` (`"it;en"`) | `languages` | codici ISO 639-1 |
| `settings.stats.{openingTime, compressProductsCategories, timeSlots[{start,end}]}` | `statsSettings` | `start`/`end` interi, ore intere, `end` è l'ora che chiude (`{9,12}` ⇄ `09:00`–`13:00`) |
| `settings.stats.crmProfilingMonths` (passo ST13b) | `statsSettings.crmProfilingMonths` | intero 1–36, **chiave nuova che il legacy non conosce**: la finestra di profilazione del CRM in mesi; assente ⇒ 12 (predefinito), un valore non intero o fuori da 1–36 ⇒ 12 con anomalia `invalidValue` |
| `settings.integrations.<provider>.status` | `integrations.<provider>.enabled` | provider: `yellgo`, `leggimenu`, `plateform`, `cooperto`, `qodeup`, `statmanager` |
| `settings.integrations.<chiave dismessa>` | (non esposta) | **segnaposto inerte** per il POS legacy, che legge `settings.integrations.<chiave>.status` senza controlli: un'integrazione tolta dal prodotto resta scritta spenta (`{ status: false, apiKey: null }`) nei documenti NUOVI di gruppo, di punto vendita (`integrations.<chiave>`, con il token a `null`), di prodotto e di categoria (`integrations.<chiave>: false`); mai letta, esposta o modificata, e i valori già salvati non si toccano. Da togliere alla dismissione del POS legacy (`shared/legacy-write/inert-integration.ts`) |
| `settings.integrations.<provider>.apiKey` | `integrations.<provider>.apiKeySet` | **generata dal server** quando l'integrazione nominata nella richiesta resta accesa e senza chiave (256 bit, `base64url`; mai rigenerata da sola, `null` su un'integrazione accesa la rigenera, ammessa anche una chiave manuale, 16–256 caratteri ASCII stampabili). Il dettaglio e la modifica non la leggono né la registrano (`apiKeySet` è calcolata dal database); la legge in chiaro **solo** `GET /v1/groups/{groupId}/integrations/{provider}/key` (PSA e D, evento `group.integrationKeyRead`). Scrittura atomica con filtro "nessuna chiave presente" (D-29, 11 dicembre 2026) |
| `priceLists.<id>` `{id, name, status, default}` | `priceLists[]` `{id, name, enabled, isDefault}` | mappa per id; esattamente uno `default` |
| `taxes[]` `{id, value, department, description, natura}` | `taxes[]` `{id, rate, department, description, vatNature}` | array; `{}` letto come lista vuota |
| `currencies.<code>` `{code, symbol}` | `currencies[]` `{code, symbol}` | simbolo legacy come entità HTML (`&euro;`), nel dominio il carattere |
| `measureUnits.<id>` `{id, value}` | `measureUnits[]` | mappa per id |
| `warehouseRules.<id>` `{id, type L/D, name, quantity, value, useLoadUnit, counterpart, default, cashL, cashD, …}` | `warehouseRules[]` `{type load/unload, …, isDefault, cashLoad, cashUnload}` | mappa per id; chiavi non gestite (`priceType`…) conservate |
| `fidelityCardRules.<code>` `{code, value, discountPercentage}` | `fidelityCardRules[]` `{currency, pointValue, discountPercentage}` | una per valuta |
| `fidelity.cardsTypes[]` `{id, status, name, discountPercentage, priceListId, prepaid{status,type,taxPercentage}, pointsCollect{status,collectionIds}, placesAvailability[ObjectId]}` | `cardTypes` | array; `placesAvailability` ⇄ `placeIds` |
| `fidelity.pointsCollections[]` `{id, status, name, pointConversion, minAmount, dateFrom, dateTo, pointsExpirationDate (Date), prizesCatalogId}` | `pointsCollections` | `prizesCatalogId` ⇄ `prizeCatalogueId` |
| `fidelity.prizeCatalogues[]` `{id, status, name, prizes[{id, status, name, description, pointsValue, extraPrice, redemptionConditions, medias.images.main}]}` | `prizeCatalogues` | `medias.images.main` esposto come `image` (descrittore o `null`), scrivibile con `{ imageId }` o `null` (forma legacy `legacyLogoDescriptor`; le altre chiavi di `medias` restano; un descrittore invariato non si riscrive); senza la funzione `media` del gruppo l'immagine non si scrive e si legge `null` |
| `productsFavorites[]` `{id, name, favorites[{_id ObjectId, position}]}` | `productFavorites` `{id, name, products[{productId, position}]}` | chiavi non gestite (`count`) conservate |
| `promotions[]` `{id, status, name, description, code, conditions{placesIds, startDate, endDate (stringhe ISO), customersIds, contactsGroupsIds, useForUsers, totalAvailableNumber, minAmount, currency, amountTax, seatExcluded, serviceExcluded, tipExcluded, deliveryExcluded, products{type,n,qt,ids}, categories{type,n,ids}}, actions{discountType, discountValue, discountValueType, productsIds, categoriesIds, freeShipping}}` | `promotions` | nomi di dominio in `doc/API.md`; id interni stringa (22 caratteri, CSPRNG) |
| `publicApi` `{ enabled, defaultRateLimitPerMinute, defaultDailyQuota }` | `publicApi` | campo **di primo livello** (passo 9A), non dentro `settings`: il legacy aggiorna `settings` per intero e lo cancellerebbe, mentre scrive solo chiavi di primo livello che nomina. Impostabile **solo dal PSA**, visibile a PSA e D. `enabled` solo se esattamente `true` (assente ⇒ API pubbliche spente: nessuna chiave del gruppo funziona); `defaultRateLimitPerMinute` e `defaultDailyQuota` (interi, 1–6000 al minuto e 1–10 000 000 al giorno) sono quelli che le nuove chiavi ereditano; `groupRateLimitPerMinute` e `groupDailyQuota` (stessi estremi) sono il **tetto di tutte le chiavi del gruppo insieme**; se assenti o non validi valgono i default della piattaforma (`PUBLIC_API_DEFAULT_RATE_LIMIT_PER_MINUTE` 60, `PUBLIC_API_DEFAULT_DAILY_QUOTA` 10 000, `PUBLIC_API_DEFAULT_GROUP_RATE_LIMIT_PER_MINUTE` 120, `PUBLIC_API_DEFAULT_GROUP_DAILY_QUOTA` 20 000) |
| `dataCluster` | `dataCluster` | id del cluster MongoDB con il database del gruppo (decisione del 2026-11-06); assente ⇒ cluster di default; letto dal nuovo backend, scritto dalla creazione dei gruppi (area 8); esposto solo al PSA |
| `insertDate`, `updateDate` | `createdAt`, `updatedAt` | `updateDate` è anche la versione per la concorrenza ottimistica delle scritture dei cataloghi |
- **Campi posseduti** (`GROUPS_OWNED_FIELDS` e `GROUPS_OWNED_CATALOGS` in `backend/src/db/collections.ts`, solo `$set`/`$unset`): `name`, `description`, `demo`, `status`, `trash`, `trashDate`, `settings.<feature>`, `settings.languages`, `settings.stats.openingTime|compressProductsCategories|timeSlots|crmProfilingMonths`, `settings.integrations.<provider>.status|apiKey`, `publicApi.enabled|defaultRateLimitPerMinute|defaultDailyQuota|groupRateLimitPerMinute|groupDailyQuota` (`GROUPS_PUBLIC_API_FIELDS`, passo 9A), `updateDate` e ogni percorso sotto `priceLists`, `taxes`, `currencies`, `measureUnits`, `warehouseRules`, `fidelityCardRules`, `fidelity.cardsTypes`, `fidelity.pointsCollections`, `fidelity.prizeCatalogues`, `productsFavorites`, `promotions`. Mai la sostituzione di `settings` o del documento.
- **Creazione** (passo 8A, `POST /v1/groups`, `newGroupDocument`): il documento intero di un nuovo gruppo si **inserisce** in una transazione (le chiavi sono tutte quelle del legacy `groups/generate`: `name`, `description: ''`, `databaseHost: ''`, `filesHost` da `GROUP_FILES_HOST`, `type: null`, `settings` con le 15 feature (`cash` e `productsVariants` accese, le altre come scelte nel form) più `languages: null`, `stats.openingTime: null` e `integrations` con i 6 provider `{ status: false, apiKey: null }` (più il segnaposto inerte descritto nella tabella dei gruppi), `status: true`, `demo`, `dealerId` (ObjectId o `null`), `apiKey`, un listino predefinito (`Listino 1`), `taxes[]`, `currencies.EUR` (`&euro;`), `measureUnits` con `pz`, tre `warehouseRules` standard (`Carico standard`, `Scarico standard`, `Reso standard`, tutte `default: true`), `fidelityCardRules.EUR`, `fidelity` vuoto, `expirationDate: null`, `places[]` ricalcolato, `trash: false`, `insertDate`, `updateDate`; mai `dataCluster`, `plan`). **`apiKey`**: 64 caratteri esadecimali da 256 bit casuali, scritta una sola volta, mai letta, restituita, registrata né accettata come credenziale; la usano solo il POS e le app legacy. È tra i campi "solo inserimento" (`GROUPS_INSERT_ONLY_FIELDS` in `db/collections.ts`: `apiKey`, `databaseHost`, `filesHost`, `type`, `expirationDate`, `insertDate`, `places`), che nessun `$set` può scrivere.
- **Non gestiti** (restano nel documento, mai letti né scritti): `apiKey` del gruppo, `databaseHost`, `filesHost`, `type`, `plan`, `expirationDate` (deprecati, D-13), `places[]` (derivato dal dominio dei punti vendita, non esposto), i provider di integrazione sconosciuti, ogni altra chiave non elencata (anche dentro gli elementi dei cataloghi). Un documento può superare i 16 MiB solo per scritture altrui: il nuovo backend rifiuta scritture che lo portano oltre 8 MiB.
- Indici: il nuovo backend non ne aggiunge (sulle collection legacy sono vietati indici univoci e TTL).

## users — utenti (collection legacy condivisa, D-03)
Realizzata come **lettura e scrittura compatibile con il legacy** (passo 3A): il documento resta nel formato legacy, la traduzione nel modello di dominio avviene nel repository (`backend/src/modules/users/`). Campi legacy principali e loro significato nel dominio:
| Campo legacy | Dominio | Note |
|---|---|---|
| `_id` | `id` | ObjectId |
| `userName` (in subordine `username`) | `username` | nuovi o cambiati: unici globalmente confrontando NFKC, spazi e minuscole (D-15); indice legacy `userName_1` univoco esatto, intatto |
| `name`, `surname`, `email`, `telephone` | `firstName`, `lastName`, `email`, `phone` | in chiaro (D-05) |
| `role` | `role` | PSA, D, SA, CA, PA, E; assente = E; altri valori (es. `API`) = nessun accesso |
| `groupId`, `dealerId` | idem | ObjectId |
| `companyId` | `companyIds` | lista nel dominio, scritta come primo elemento (D-08) |
| `placeId`, `placesId` | `placeIds` | unione in lettura; in scrittura `placeId` = primo, `placesId` = tutti (D-08) |
| `status`, `trash` | `status` (`active`/`disabled`), `trashed` | booleani legacy |
| `trashDate` | `trashedAt` | data del cestino, scritta e tolta con `trash` (passo P2); assente se cestinato dal legacy |
| `settings.language`, `settings.theme`, `settings.hiddenInStats` | `language`, `theme`, `hiddenInStats` | `theme` è `light`, `dark` o `system`: se manca o non è valido, in lettura vale `system` (il legacy ignora la chiave). In lettura, se manca `settings.hiddenInStats`, vale il residuo `permissions.hiddenInStats` |
| `pinOnlyLogin` (primo livello del documento) | `pinOnlyLogin` | booleano ("Solo login", l'app del punto vendita accetta il solo PIN); se manca o non è un booleano vale `false` (il secondo caso è segnalato come anomalia `invalidType`); un utente nuovo lo riceve sempre, `false` se non dato |
| `description` | `description` | testo libero fino a 1000 caratteri; `null` lo svuota |
| `permissions.<modulo>.{r,w}`, `permissions.status` | `permissions.modules`, `canManagePermissions` | D-06; tutti i 14 moduli (`logs` solo `r`; `crm` dal passo ST13b, con `crm.w` efficace dal passo ST13c); PSA e D mostrano i valori effettivi, tutto vero (D-28); `permissions.apps.cash` ⇄ `pos` (sotto) |
| `password` | — | hash legacy HMAC-SHA512 (D-04); al cambio password scritto se la coesistenza è attiva, rimosso se è spenta |
| `tokens` | — | JWT legacy; svuotato a revoca, cambio password, disattivazione (D-11) |
| `pin` | `pinSet` | 3–6 cifre **in chiaro** (lo richiede il POS legacy, che lo confronta lato client); **mai restituito né registrato**, l'hash arriverà con il dominio cassa; non revoca sessioni |
| `avatar` | `avatar`, `hasAvatar` | data URL PNG/JPEG/WebP verificato dai magic bytes, ≤ 200 KB; solo nel dettaglio; un valore legacy non mostrabile ⇒ `avatar: null`, `hasAvatar: true` |
| `servicesId` | `serviceIds` | ObjectId di prodotti del gruppo con `type: 'service'`; ≤ 200 |
| `shiftTime` | `shiftTime` | turni, sotto |
| `permissions.apps.cash` | `pos` | dati della cassa, sotto |
| `insertDate`, `updateDate` | `createdAt`, `updatedAt` | |
- Scrittura solo con `$set`/`$unset` dei campi posseduti (elenco nel registro delle collection del backend: `USERS_OWNED_FIELDS`, ora con `description`, `avatar`, `pin`, `servicesId`, i flag di tutti i 13 moduli, `permissions.status`, i percorsi di `permissions.apps.cash.*` uno per uno e `shiftTime.status|weeksGeneric|daySpecial`; `USERS_OWNED_TREES` per le mappe a chiavi dinamiche `permissions.apps.cash.options.priceLists.<id>` e `shiftTime.daySpecial.<data>`), mai sostituzione del documento né di `permissions`, `settings`, `shiftTime`. Le chiavi residue non gestite (`sub.productsStatus`, `sub.deleteTableProductReason`, `options.service`, `permissions.hiddenInStats`) restano. I campi nullable si svuotano davvero con `null`.
- Indici aggiunti dal nuovo backend (non univoci): `groupId_1_role_1`, `dealerId_1`.
- **Moduli della matrice** (14: i 13 del form legacy, in ordine, più `crm` in fondo): `groups`, `users`, `companies`, `places`, `documents`, `products`, `calendar`, `warehouse`, `contacts`, `fidelity`, `settings`, `stats`, `logs` (solo `r`), `crm` (passo ST13b). Assente o non booleano ⇒ `false` con anomalia (in produzione `fidelity` manca in ~950 utenti, `stats.w` in 33). Moduli del nucleo (producono permessi): `groups`, `users`, `companies`, `places`, `fidelity`, `products`, `contacts` (dal passo K1: `contacts:read` e `contacts:write`, nel tetto di PSA, D, SA, CA e PA), `documents` (dal passo V1: `documents.r` dà `sales:read`, nel tetto di PSA, D, SA, CA e PA; il flag `w` non dà nessun permesso e un attore lo concede ad altri solo se lo ha lui stesso), `logs`. Default per ruolo (form legacy): tabella in `doc/Technical-Guide.md` §6. **Modulo `crm`** (passo ST13b, chiave `permissions.crm.{r,w}` **nuova**, che il form legacy non conosce): `crm.r` dà `crm:read` e `crm:export`; **dal passo ST13c `crm.w` dà `crm:manage` (gestione di tag, regole e segmenti, solo SA) e `crm:tag` (tag manuali sui clienti: SA, CA e PA)**, e ogni scrittura richiede anche `crm:read` (nel passo ST13b `crm.w` era un flag solo dati); **assente non è un'anomalia ma «nessun permesso»** (un utente salvato prima del modulo non ha la chiave e nessun default implicito la sostituisce: la dà solo `npm run migrate:crm`, ai SA con `stats.r`, e dal passo ST13c anche `crm.w: true` ai SA con `crm.r` e senza chiave `crm.w`; un `crm.w: false` esistente non si tocca mai); il modulo è fuori dal tetto di PSA, D ed E (la loro matrice non conta), `crm:export` e `crm:manage` sono nel solo tetto del SA e `crm:tag` in quello di SA, CA e PA; PSA e D accendono `crm.r` e `crm.w` solo creando un SA. Default per ruolo `[PSA e D, SA, CA, PA, E]`: `crm` = `[-, rw, -, -, -]` (dal passo ST13c il SA ha anche `w`). Un client che riscrive l'intera matrice senza la chiave la toglie.

### users.permissions.apps.cash ⇄ `pos`
Struttura `permissions.apps.cash = { status, sub, options }` ⇄ `pos = { enabled, grants, options }`. Presente in tutti gli 8750 utenti di produzione. Un utente nuovo ha tutte le chiavi (flag falsi o `null`).
- `status` ⇄ `pos.enabled`. **Default** per ruolo: PSA e D spenta e nessun flag; SA, CA, PA, E cassa abilitata con `discount`, `priceChange`, `invoices`, `freeSale`.
- **`sub` ⇄ `pos.grants`** (permessi): 47 flag booleani. Stesso nome nel dominio e nel legacy per 35 di essi: `discount`, `discountReason`, `onlyHigherPrice`, `invoices`, `freeSale`, `contacts`, `bypassAutomaticCash`, `deleteUserShiftDetail`, `receiptCancellation`, `manageService`, `tableCheckoutActiveDesk`, `deleteTable`, `deleteTableReason`, `deleteTableProduct`, `deleteTableProductReasonNotSent`, `deleteTableProductReasonSent`, `advancedReport`, `advancedReportPin`, `reworkSale`, `sentProducts`, `notSentProducts`, `lockProducts`, `tableEngage`, `tableMerge`, `tableClose`, `checkoutPartition`, `checkoutSeparation`, `moveProducts`, `unlockTable`, `resendProducts`, `searchProducts`, `rider`, `cashEnabled`, `handheldEnabled`, `handheldWallet`. I 12 con nome diverso:
  | Dominio | Chiave legacy |
  |---|---|
  | `fiscalClosure` | `posClosure` |
  | `priceChange` | `prices` |
  | `selectSaleUser` | `selectUserSale` |
  | `printPrebill` | `preblling` (refuso legacy conservato) |
  | `printReceipt` | `receipt` |
  | `tablePrebillActions` | `tablePrebillingActions` |
  | `roomsTableQuickTotals` | `roomsTableViewQuickTotals` |
  | `roomsRoomsPrices` | `roomsRoomsViewPrices` |
  | `roomsTablePrices` | `roomsTableViewPrices` |
  | `roomsOnlyHigherSeatsQuantity` | `roomsOnlyHigherSeatsQunatity` (refuso legacy conservato) |
  | `editSentWeightQuantity` | `editQuantitySentWeightProduct` |
  | `tableSplit` | `tableSepare` |
  In più: `discountMaxPercentage` ⇄ `sub.discountMaxPercentage` (0–100, `null` = nessun tetto), `servicePercentage` ⇄ `sub.service` (0–100 o `null`), `automaticCash.<dispositivo>.<flag>` ⇄ `sub.automaticCash.…` con `glory` (`withdrawal`, `deposit`, `archive`, `archiveAll`, `unlockNote`, `unlockCoin`, `collectVerify`), `cashMatic` (`withdrawal`, `deposit`, `change`, `refill`, `archive`, `archiveAll`), `vne` (`withdrawal`, `refill`, `archive`, `archiveAll`, `tools`), `azkoyen` (`withdrawal`, `deposit`, `backoffice`, `status`), `cashSystem` (`withdrawal`).
- **`options` ⇄ `pos.options`** (preferenze, non permessi), stesse chiavi: 34 booleani (`extendedCart`, `noSeparator`, `skipCheckoutButton`, `showLastSaleValue`, `quickPriceList`, `advancedDiscount`, `productsPagination`, `productsShortName`, `invertedCart`, `deskPrintOrderDefault`, `deliveryTakeawayCompletedDefault`, `deliveryTakeawayShowOrderDetailOnSave`, `deliveryTakeawayShowProduction`, `reducedProducts`, `reducedProductsTable`, `reducedTables`, `enlargedCategories`, `tableCartPriority`, `sendOrderRemainButton`, `viewTableStatus`, `viewTableUser`, `viewTableCustomer`, `viewTableStartDate`, `genericProductPriceFocus`, `roomsGridActive`, `roomsGridActionbarOpened`, `removeFiltersProductSelect`, `removeFiltersOnSearch`, `darkMode`, `departmentsDialog`, `skipFiscalReceiptTypeRequest`, `productsUppercase`, `productsBold`, `roomsLegend`) più: `favoritesId` (id di `groups.productsFavorites[]` del gruppo o `null`), `side` e `sideRooms` (`dx`, `sx`), `virtualKeyboard` (`''`, `pb`, `p`, `mb`, `m`), `template` (4 temi `material-tealwhite|whitepurple-light|dark` o `null`), `productsFontSize` e `productsShortNameFontSize` (`s`, `m`, `l`; in lettura anche maiuscolo), `roomsTablesColumns` (4, 5, 6, 8, `null`; in lettura anche stringa numerica), `roomsTablesColumnsHandheld` (2, 3, 4, `null`), `roomsGridZoomHandheld` (1, 1.5, 2, 2.5, 3), `productsColorStyle` (`line`, `fill`), `handheldTextZoom` (85–125 a passi di 5), `handheldCategoriesLayout` (`scroll`, `slidein`, `list`), `handheldCategoriesRows` (1, 2), `handheldProductsColumns` (1–4), `handheldMenuPosition` (`bottom`, `top`), `handheldSubcategoriesVisibility` (`auto`, `visible`, `hidden`), `quickDiscount` (0–100 o `null`), `defaultPriceListId` (listino con cui il POS è partito, lo scrive il POS), `priceLists` ⇄ mappa legacy `{ <priceListId>: { status, selected } }` (`[{ priceListId, enabled, isDefault }]`). Default del form: `side`/`sideRooms` `dx`, `virtualKeyboard` `''`, `template` `material-whitepurple-light`, font `s`, zoom 2, `productsColorStyle` `line`, `handheldTextZoom` 100, `handheldCategoriesLayout` `scroll`, `handheldCategoriesRows` 2, `handheldProductsColumns` 2, `handheldMenuPosition` `bottom`, `handheldSubcategoriesVisibility` `auto`, `priceLists` = tutti i listini del gruppo con `status: true` e `selected` il predefinito.
- **Default di lettura dei grant:** `cashEnabled` e `handheldEnabled` valgono **`true` quando la chiave manca** (o è `null`/non booleana, con segnalazione), come il `!== false` del form legacy; `handheldWallet` e ogni altro grant `false`. Un utente nuovo (anche `PSA` e `D`) ha `cashEnabled` e `handheldEnabled` a `true` e `handheldWallet` a `false`. I valori delle nuove preferenze sono numeri interi e testi, come li scrive il legacy; un valore fuori elenco si legge come il default.
- Chiavi legacy non gestite, conservate: `sub.productsStatus`, `sub.deleteTableProductReason`, `options.service`, `permissions.hiddenInStats`.

### users.shiftTime ⇄ `shiftTime`
| Legacy | Dominio | Note |
|---|---|---|
| `shiftTime.status` (in lettura anche `ststus`, 64 documenti) | `enabled` | |
| `shiftTime.weeksGeneric[]` `{start, end, days{"0".."6"{active, values[{start,end}]}}}` (in lettura anche `weekGeneric`, 20 documenti, un blocco senza date) | `weeks[]` `{from, to, days{"0".."6"{active, slots[{start,end}]}}}` | `start`/`end` del blocco sono date (`Date`); senza date = blocco predefinito (uno solo) |
| `shiftTime.daySpecial.<YYYY-MM-DD>` `{free, values[]}` | `specialDays[]` `{date, dayOff, slots}` | mappa per data |
Orari `HH:mm`. Limiti: 20 blocchi, 10 fasce per giorno, 366 giorni speciali. `0` è la domenica.

## dealers — anagrafica dei dealer
Realizzata (passo 4A, D-09, decisione dell'utente del 2026-11-06): una ragione sociale per ogni dealer. **`_id` = `_id` dell'utente D collegato**, così `groups.dealerId` (id dell'utente D) resta valido.
| Campo | Tipo | Note |
|---|---|---|
| `businessName` | string | ragione sociale, 1–200 |
| `vatNumber` | string \| null | P.IVA: IT 11 cifre, altri paesi 2–30 alfanumerici; univoca quando presente |
| `fiscalCode` | string \| null | IT: 16 alfanumerici o 11 cifre |
| `address` | `{ street, postcode, city, province, countryCode }` \| null | IT: provincia di 2 lettere; `countryCode` ISO 3166-1 alpha-2 |
| `pec`, `email` | string \| null | |
| `sdiCode` | string \| null | codice destinatario, 7 caratteri |
| `phone` | string \| null | |
| `source` | `manual` \| `migration` \| `user` | creato da "Nuovo dealer", dalla migrazione o dalla creazione di un utente D |
| `createdAt`, `updatedAt`, `createdBy` | | |
Nessun validatore del database (D-32); indice univoco parziale `vatNumber_1` (solo quando è stringa). Campo **opzionale** `priceOverrides` (passo 9-ter/4): `{ plans?: { <chiavePiano>: centesimi }, services?: { <servizio>: centesimi } }`, parziale, stessi limiti del listino (al più 30 piani); assente = nessuna personalizzazione; scritto solo dal PSA (`PUT /v1/dealers/{dealerId}/price-overrides`) con un `$set` guardato dal valore letto, un insieme vuoto lo toglie (`$unset`); non compare nelle risposte dell'anagrafica. Campo **opzionale** `integrations.aruba` (passo EI1): l'account Aruba del dealer per la fatturazione elettronica (hub `aruba__<id del dealer>`), vedi **Account Aruba** sotto; scritto solo dal PSA con `$set`/`$unset` della sola chiave `integrations.aruba` (mai la sostituzione del documento, le altre chiavi di `integrations` restano), non compare nelle risposte dell'anagrafica. Creazione del dealer e del suo utente D nella stessa transazione; l'eliminazione definitiva dell'utente D elimina anche l'anagrafica. I dealer esistenti sono stati registrati con lo script `migrate:dealers` (ragione sociale = username) il 2026-11-06: 1 in `development`, 5 in `production`.

## userCredentials — credenziali del nuovo backend
Realizzata (passo 3A, D-03): `_id` = id dell'utente, `passwordHash` (scrypt `scrypt$N$r$p$salt$hash`, facoltativo), `legacyHashFingerprint` (SHA-256 dell'hash legacy da cui deriva, o null), `passwordChangedAt`, `failedLogins`, `lockedUntil` (blocco progressivo dal 5° fallimento: 1, 2, 4, 8, poi 15 minuti; azzerati dal reset dell'amministratore), `mustChangePassword` (password provvisoria impostata da un amministratore: va cambiata al primo accesso; passo 3B), `lastLoginAt`, `createdAt`, `updatedAt`. Nessun indice oltre `_id`.

## companies — aziende (originale nel database del gruppo, copia nel common, D-20)
Realizzata come **lettura e scrittura compatibile con il legacy** (passi 5A, 5.6 e 6A): il documento resta nel formato legacy nel database `<env>_<groupId>` e se ne tiene una copia intera nel common (stesso `_id`, `groupId` ObjectId sempre dal nome del database), scritta solo con `replaceOne` filtrato da `{_id, groupId}` dal servizio di scrittura (`backend/src/shared/legacy-write/`), dal comando `sync:copies` (solo development) e dal legacy nel punto in cui scrive (`COMMON_COPY_ENABLED`). Nessun `$jsonSchema`. La lista legge le copie (solo tramite `group-mirror.ts`, campi in allowlist: `_id`, `name`, `trash`, `code`, `city`, `countryAreaCode`, `countryCode`, `status`); il dettaglio e le scritture usano l'originale del database del gruppo. Modello di dominio e route in `doc/API.md` ("Aziende") e `doc/Technical-Guide.md` (§6 "companies").

**Indici** (copie nel common, tutti non univoci, perché una copia non va mai rifiutata e la partita IVA non è unica nei dati: 6 doppioni noti in produzione, `doc/Tasks.md` 6.1): `groupId_1__id_1`, `groupId_1_name_1`, `groupId_1_status_1`, `groupId_1_code_1`. L'univocità della partita IVA (`code`) tra le aziende non cestinate di un gruppo è controllata dal servizio di scrittura nella transazione (forma normalizzata: spazi tolti, maiuscolo, prefisso `IT` davanti a undici cifre). Nei database dei gruppi non si aggiungono indici (collection legacy).

**Campi posseduti** (`COMPANIES_OWNED_FIELDS`, solo `$set` sul percorso foglia o sull'intero array; mai la sostituzione di `settings`, `fattura_elettronica` o `medias`):
| Legacy | Tipo BSON | Dominio |
|---|---|---|
| `name`, `code`, `code2`, `address`, `postcode`, `city`, `countryAreaCode`, `countryCode`, `currencyCode` | string (`code2` anche `''`) | `name`, `vatNumber`, `fiscalCode`, `address.street/postcode/city/province/country`, `currency` |
| `email`, `telephone` | string o `null` | `email`, `phone` |
| `status`, `trash` | boolean | `status` (`active`/`disabled`), `trashed` (`trash` solo da cestino e ripristino) |
| `trashDate` | Date (assente se cestinata dal legacy) | `trashedAt`; scritta con `trash: true` e tolta al ripristino, anche nella copia (passo P2) |
| `expirationDate` | Date o `null` | `expirationDate` (mai l'epoca del legacy) |
| `fattura_elettronica.{hub, IdTrasmittente_paese, IdTrasmittente_codice, codice_eori, email, codice_destinatario, albo_professionale, ap_numero_iscrizione, ap_provincia, ap_data_iscrizione, rea_ufficio, rea_numero, rea_capitale_sociale, rea_soci, rea_liquidazione, regime_fiscale}` | string (16 chiavi, `''` se vuote) | `eInvoicing.*` |
| `invoicesPS`, `invoicesPSValues` | `'prefix'`/`'suffix'`/`null`; array `{name, cash}` | `invoiceNumbering.position`, `.values` |
| `settings.global.lastInvoiceNumber`, `settings.global.discountLines`, `settings.api.cerved` | Int32 o `null`; boolean; boolean | `invoiceNumbering.lastInvoiceNumber`, `.discountLines`, `.cervedLookup` |
| `banks` | array `{id, name, iban, abi, cab, bic, default}` (stringhe, `id` stringa generata dal server di 24 caratteri esadecimali) | `bankAccounts` |
| `ticketsSuppliers` | array `{id, name, cuts[Int32/Double/null]}` | `mealVoucherIssuers` |
| `settings.global.{enableLoginSignup, showPrivacyPage, showTermsPage}` e `settings.ecommerce.*` (27 chiavi: 24 boolean, `listId` string, `minAmount` `{<valuta>: {code, value}}`, `showProductRemainingQuantity` numero) | boolean, string, oggetto, Int32/Double | `customerApp.*` (`listId` → `priceListId`, `minAmount` → `minimumOrder`) |
| `medias.images.{internalFileName, externalUrl, customersAppLogoLight, customersAppLogoDark}` | string, string, descrittore del file o `null` | `media.*` (i logo si rimuovono o si impostano da un'immagine del gruppo, passo 6B: descrittore di undici chiavi, vedi `files`) |
- I numeri sono scritti come il driver serializza un numero JS: intero nel range Int32 → Int32, altro → Double, come il legacy.
- **Non posseduti** (restano nel documento, mai scritti né restituiti): `groupId` (derivato dal database), `insertDate`, ogni chiave sconosciuta al primo livello, in `settings`, `settings.global|api|ecommerce`, `fattura_elettronica` e `medias`/`medias.images`, i sotto-oggetti dei descrittori dei logo (`mmThumb`…). Alla creazione il documento è completo (`fattura_elettronica` 16 chiavi con `regime_fiscale` `RF01`, `settings` con le 27 chiavi `ecommerce`, array vuoti, `invoicesPS` `null`, `medias.images` con le quattro chiavi); un blocco mancante o vuoto in un'azienda esistente è completato con i default delle chiavi non impostate dalla scrittura.
- **Versione** (`ETag`/`If-Match`): SHA-256 di `_id` e di tutti i percorsi posseduti (tranne `updateDate`), con i tipi BSON esatti.
- Dati sensibili: `banks[].iban/abi/cab/bic` sono restituiti a chi legge l'azienda e non compaiono mai nei log né nel registro delle attività; sono comunque copiati nella copia del common e negli snapshot di vendite e documenti del legacy.

## places — punti vendita (originale nel database del gruppo, copia nel common, D-20)
Copia intera del documento `places` del gruppo (collection `mirror`), comprese le parti incorporate (dispositivi, sale, magazzini, integrazioni con le loro credenziali: rischio accettato in Tasks §0.3, il backend non le legge mai: la lista legge solo i campi dell'allowlist). Indici (tutti non univoci): `groupId_1__id_1`, `groupId_1_name_1`, `groupId_1_companyId_1`, **`groupId_1_status_1`** (passo 7A).

**Modello di dominio** (passo 7A, `doc/Tasks.md` 7.1, riferimento in `doc/API.md` "Punti vendita"): Generale, Licenza e Orari; le impostazioni arrivano con il passo 7B.

| Campo di dominio | Campo legacy | Note |
|---|---|---|
| `id`, `groupId` | `_id`, (nome del database) | `groupId` dall'accesso verificato |
| `name`, `companyId` | `name`, `companyId` | `companyId` ObjectId di un'azienda del gruppo non nel cestino |
| `address.street/postcode/city/province/country` | `address`, `postcode`, `city`, `countryAreaCode`, `countryCode` | `null` dopo il cestino del legacy: letti senza errore |
| `contactName`, `email`, `phone` | `contact`, `email`, `telephone` | |
| `priceListId`, `ecommercePriceListId` | `listId`, `ecommerceListId` | id di un listino attivo del gruppo |
| `invoiceSeries` | `invoicePS` | `name` di una serie dell'azienda (`invoicesPSValues`), `null`, `false` storico |
| `priceLists` | `general.priceLists` | `[{ id, allYouCanEat, ayceCode1, ayceCode2 }]`, array intero |
| `trashed`, `createdAt`, `updatedAt` | `trash`, `insertDate`, `updateDate` | |
| `license.plan` | `plan` | valore memorizzato così com'è (`basic`, `advanced`, `enterprice`, `tgm-secondary`, `desk-secondary`, storici `professional`, `''`); solo PSA (il D alla creazione) |
| `license.expirationDate`, `license.status` | `expirationDate`, `status` | PSA e D; `status` booleano ↔ `active`/`disabled`; mai l'epoca |
| `license.sentry` | `platform.sentry` | solo PSA; il resto di `platform` non è posseduto |
| `openingHours.timezone` | `timezone` | IANA |
| `openingHours.week`, `.special` | `openingTime.weekGeneric` (chiavi `'0'`…`'6'` → `{ active, values: [{ start, end }] }`), `openingTime.daySpecial` (`'YYYY-MM-DD'` → `{ closed, values }`) | scritti come valori interi; le altre chiavi dell'oggetto memorizzato si conservano; in lettura la fascia con `start` ed `end` entrambi vuoti (segnaposto che il backoffice legacy scrive sui giorni senza orari) si ignora |
| `openingHours.deliveryTime.week`, `.special` | `delivery.time.weekGeneric`, `delivery.time.daySpecial` | stessa forma |

**Impostazioni (passo 7B):** tredici blocchi, ciascuno posseduto come percorsi foglia (elenco in `shared/legacy-write/place-settings.ts`): `cashSettings` ↔ `general.*` (tranne `priceLists`) e `advancedReport.logs`; `printing` ↔ `receipt`, `prebilling`, `ordering`; `payments` ↔ `payments` e `paymentTypes`; `tables` ↔ `roomsSettings.*` tranne `reservation`; `reservations` ↔ `roomsSettings.reservation.*` (anche `suspendedToday`, scritta anche dal POS: una scrittura del POS dà `412` al successivo `If-Match`); `delivery` ↔ `deliveryTakeAway` e `delivery` tranne `time`; `selfOrdering`; `kiosk`; `appointments` ↔ `appointment`; `externalDisplay`; `fidelity`; `tobacco` ↔ `tgm`; `media` ↔ `medias.images.*`. Il blocco `tables` ha anche `roomsSettings.tableIdleMinutes` (intero 15, 20 o 30, default 30), `roomsSettings.defaultSeats` (intero 0–99 o `null`, default `null`; "Coperti di default"), `variantsPerRow` (boolean, **default `true`** se manca), `discountReasons` e `deleteReasons` (array di testi, default `[]`: 1–100 caratteri, senza caratteri di controllo né `;` (solo in scrittura) né doppioni senza distinguere le maiuscole, al massimo 50) e `reasonsFreeText` (boolean, **default `true`** se manca); un punto vendita nuovo li riceve con questi valori e il duplicato li copia. Posseduti anche, come copie calcolate, `roomsSettings.delivery`, `deliveryAutoOrderingTime`, `deliverySendPrebillingOnSave`, `tableGroupName` e `roomsSettings.tableGroups` (oggetto intero con `mergeProductsPrint`, copia di `ordering.mergeProductsPrint`). Tipi come `prepareData` (Int32 o `null` per gli interi, Int32/Double per i numeri, `''` dove il form scrive `''`, `templateId` ObjectId); le liste e le mappe si scrivono intere (le mappe per valuta e lingua fuse con le chiavi memorizzate). Posseduti anche `payments.paymentDiscountAuto` (boolean, default `false`), `payments.paymentTypes[].specificPayment` (boolean, scritto sempre; letto `false` se manca o non è boolean) e `ordering.notesFontSize` (font `R-C`, default `1-1`; il template di creazione li contiene). Le chiavi sconosciute o storiche dentro i blocchi (`ordering.fontSize`…) restano.

**Liste, integrazioni e impostazioni rivenditore (passo 7F).** `devices[]`, `printStations[]`, `productionCenter[]`, `rooms[]` (con `tables[]` e `view`) e `storages[]` sono posseduti come **array interi scritti elemento per elemento** (`shared/legacy-write/place-lists.ts`): il backend manda frammenti (id e chiavi cambiate) che il writer sovrappone all'elemento memorizzato con lo stesso id **dentro la transazione**, così restano le chiavi del POS (`devices[i].info`, `devices[i].status`, `rooms[].view.subtables` e quelle per tavolo), gli artefatti del vecchio form (`__index`, `__listName`, `__printStationsLabels`) e ogni chiave sconosciuta, e un valore invariato conserva il tipo BSON. Id: testo `createId` del vecchio backoffice (dispositivi, postazioni, centri, sale, tavoli), `ObjectId` per `storages[].id`. Forme: dispositivo (36 chiavi del form, con `multisafepayAppStatus`, `multisafepayQrStatus`, `satispayStatus` (booleano, default `false`, abilita Satispay sul dispositivo) e `multisafepayTerminals[]` — array di `{ terminalId, name }` stringhe, senza id, **scritto per intero**, al massimo 20, `terminalId` unico nel dispositivo; i campi singoli rimossi dal legacy `multisafepayTerminalId` e `multisafepayName` non sono posseduti: se un documento li ha, restano com'è, nomi derivati `externalDisplayName`, `secondaryCompanyPrinterName`, `favoritesGroupName`, `status: { busy, userName }` creato una sola volta), postazione (`id, name, driver, host, pulseNumber, pulseNumberSecondary, upsideDown, exitsCut, summaryCategoriesIds, summaryPrintStationsIds`), centro (`id, name, capacity`), sala (`id, name, listId, service, tax, deviceId, seatsRequest, seatsRequired, autoService, priceListsRequest, handheldVisibility, printStations, tables, view { type, status, h, w }`), tavolo (`id, roomId, name, seats, userId, view { w, h, x, y, shape }`), deposito (`id, name, cash, ecommerce`). **Versione:** i dispositivi entrano nella versione solo con l'id e le chiavi possedute (il battito del POS non cambia la versione); `rooms` e `storages` per intero (il POS riscrive `rooms`: una sua scrittura dà `412`). `integrations.*` è posseduto **chiave per chiave** (16 provider, compreso `multisafepay`: `status`, `terminalGroupId` (`A-Za-z0-9_-`, 1–64 o `null`), `qrSecondsActive` intero 60–31 536 000 default 600, `qrStatus` e le due credenziali `terminalGroupApiKey` e `websiteApiKey`; i flag `has…ApiKey` del legacy non sono posseduti; le chiavi che nessuno possiede, come `integrations.floodOrders` e `plateform.locationId`, restano; `tsh.tshCategories` è posseduta ma la scrive solo il server con la sincronizzazione delle categorie di TS Hospitality (passo IN: `shared/legacy-write` `SERVER_WRITTEN_PATHS`), nessun campo di una richiesta la imposta, e si legge soltanto come `tsh.categories`); le **credenziali** (Stripe `privateKey` e `webhookPrivateKey`, MultiSafepay `terminalGroupApiKey` e `websiteApiKey`, `appToken`, `apiKey`, `username`, `password`, `keyId`, `tsh.id`/`secret`) sono scritte come testo o `null`, mai lette in memoria né restituite (solo `…Set`). **`satispay.activationCode` non è più posseduto** (passo IN): il codice monouso non si salva; un valore rimasto in un documento del legacy resta dov'è, non si legge né si restituisce, e l'attivazione di Satispay lo toglie (`$unset`) quando scrive `satispay.keyId` (`UNSETTABLE_PATHS`). `tsh.testMode` è riservato a PSA e D; `tsh.propertyId` è `^[A-Za-z0-9_-]{1,64}$`; i valori cambiati di `tsh.categoriesMap` devono essere id della copia `tshCategories`. `server.ip` e `connectorAddress` sono posseduti; `platform.sentry` è nelle impostazioni rivenditore. Il feed `reserve_with_google` segue le chiavi `integrations.reserveWithGoogle.*` e `companyId` (record scritto se attivo e completo e non nel cestino, altrimenti rimosso). Chiavi sconosciute o storiche (`service`, `roomsListId`, `handheldsListId`, `ordering.fontSize`…) restano e non sono restituite.

**`email_templates` (database del gruppo, `legacy-write`, passo T2):** `{ _id, name, text, html, insertDate, updateDate }`: nessun `groupId`, nessun `trash` (l'eliminazione è definitiva), nessuna copia nel common, nessun indice (il legacy non ne crea, nemmeno questo backend). Campi **posseduti** (`EMAIL_TEMPLATES_OWNED_FIELDS`): `name`, `text`, `html`, `insertDate`, `updateDate`. Il backend inserisce documenti interi (`_id` generato, le due date uguali), imposta `name`/`text`/`html`/`updateDate` con `$set` (solo se la data di aggiornamento è ancora quella letta: nessuna perdita di modifiche) ed elimina per `_id`; non scrive mai altre chiavi. `html` fino a 256 KB, `text` fino a 64 KB, `name` fino a 150 caratteri; l'HTML è memorizzato come inviato. La **versione** (`ETag`/`If-Match`) è un HMAC di `_id`, `name`, `text`, `html` e `updateDate`: una modifica del legacy a uno di essi la cambia. Gli ObjectId dei `templateId` dei punti vendita (`appointment.email.templateId`, `roomsSettings.reservation.<emailNotification|email|emailConfirmedStatus|emailRefusedStatus|emailChangeStatus>.templateId`) li verificano il salvataggio del punto vendita (`PlacesRepository.missingTemplates`) e l'eliminazione del template, che li cerca nelle **copie** dei punti vendita (`common.places`, cestinati inclusi) con una lettura fissa (`findPlacesUsingTemplate` in `group-mirror.ts`: percorsi fissi, restituisce solo `_id`, `name` e `companyId`, quest'ultimo per filtrare per perimetro; `MIRROR_FIELDS` non è stato esteso).

Scritture dal nuovo backend (passo 5.6 e 7A, servizio interno `doc/Technical-Guide.md` §7): nel database del gruppo `$set` dei soli **campi posseduti** (`PLACES_OWNED_FIELDS`): `name`, `address`, `postcode`, `city`, `countryAreaCode`, `countryCode`, `contact`, `email`, `telephone`, `companyId`, `listId`, `ecommerceListId`, `invoicePS`, `timezone`, `plan`, `status`, `trash`, `expirationDate`, `updateDate`, `trashDate` (con `trash`, passo P2) e i percorsi foglia `general.priceLists`, `platform.sentry`, `openingTime.*`, `delivery.time.*`, quelli delle impostazioni (7B), `integrations.*`, `server.ip`, `connectorAddress` e le cinque liste (`devices`, `rooms`, `storages`, `printStations`, `productionCenter`, scritte elemento per elemento, passo 7F); mai i blocchi interi né chiavi sconosciute. **Creazione** con il template completo nella forma del vecchio backoffice (`prepareData`: ogni blocco con i suoi default, `ordering.numberFontSize`, `receipt.noFiscalTaxes*`, `receipt.invoiceQt: 1`, `roomsSettings.exitsNumber: 5` con le chiavi deprecate calcolate, `kiosk.mode` `sale`, `integrations.*` senza credenziali, `platform: { sentry }`), `plan` `basic`, `timezone` `Europe/Rome`, le due settimane di sette giorni chiusi e un deposito `{ id, name, cash: true, ecommerce: false }`. **Duplicazione:** copia di tutto il documento (ogni chiave, depositi con gli stessi id, integrazioni con le credenziali) con nuovi `_id`, `insertDate`, `updateDate`, `trash: false` e il nome `<nome> (Copy)`; la chiave di negozio (passo 7C) non si copia. **Effetti collaterali** nella stessa transazione, a ogni scrittura di un punto vendita: `groups.places` ricalcolato per intero (`[{ _id, insertDate }]` di tutti i punti vendita del gruppo, cestinati inclusi, `$set`); `reserve_with_google` (common, chiave logica `(groupId, placeId)`, record `{ groupId, companyId, placeId, category, name, telephone, url, geo { latitude, longitude, address { streetAddress, locality, postalCode, country } } }`): `deleteOne` al cestino e all'eliminazione, upsert al ripristino e alla duplicazione solo se l'integrazione è attiva e completa con la regola del legacy, nulla a creazione e modifica. La concorrenza è ottimistica sulla versione dei soli campi posseduti (`_id`, campi e percorsi posseduti, `trash`, `companyId`; SHA-256 di una forma canonica): una scrittura del POS su chiavi non possedute non la cambia.

## syncIssues — discordanze tra database dei gruppi e copie
Realizzata (passo 5A), senza validatore: `_id`, `runId` (esecuzione di `sync:copies`), `detectedAt`, `kind` (`missingCopy`, `differentCopy`, `extraCopy`, `idCollision`, `invalidCopy`, `groupIdMismatch`, `orphanCompany`, `databaseWithoutGroup`, `unknownCluster`, `nonObjectId`), `collection` (`companies`, `places` o null), `groupId`, `documentId`, `repaired`. Solo id, nessun valore dei documenti né dato personale. Indici: `runId_1`, `kind_1_detectedAt_-1`, TTL `detectedAt_ttl` a 180 giorni.

## settings — impostazioni di piattaforma
Realizzata (passo 9-ter/4), collection `new` del common; **sostituisce** la `platformSettings` mai realizzata. Un documento per chiave: `{ _id, key, value, updatedAt, updatedBy }`. L'unica chiave ora è `PRICE_LIST` (il codice ammette solo le chiavi note). Indice: `key_1` **univoco**. Solo il PSA scrive (evento `priceList.updated` nel registro attività). Senza documento vale il listino di default (i valori del legacy).

`PRICE_LIST.value` = `{ plans: { <chiavePiano>: centesimi }, services: { extraDesk, kiosk, api, tobaccos, reservationWidget, floodPay, arubaEInvoicing, reserveWithGoogle, bizerba, fliteAccount: centesimi } }`: importi in **centesimi di euro, IVA esclusa, per punto vendita al mese** (`fliteAccount`: per **account fLite** al mese, default 1000), interi da 0 a 10 000 000; la chiave di un piano rispetta `^[A-Za-z0-9_-]{1,30}$` (al più 30 piani: si può prezzare qualsiasi valore di `plan` memorizzato, es. `professional`); i nove servizi ci sono sempre tutti. Default: `basic` 2000, `advanced` 3000, `enterprice` 4000, `tgm-secondary` 0, `desk-secondary` 500; `extraDesk` 500, `kiosk` 1500, `api` 500, `tobaccos` 1300, `reservationWidget` 1000, `floodPay` 1500, gli altri 0. Non c'è storico dei prezzi: lo storico sono le chiusure (`billingClosures`), che conservano i prezzi applicati.

Oltre al listino, la collection contiene un documento di blocco per anno, chiave `BILLING_LOCK:<AAAA>` con valore `{ counter }`: congelamento e sblocco della base dei rinnovi, chiusura e riapertura di un mese lo incrementano dentro la loro transazione, così due operazioni concorrenti sullo stesso anno vanno in conflitto e una sola riesce. Non è un dato da leggere né da modificare a mano.

Un terzo documento di blocco, chiave `FLITE_ACCOUNTS_LOCK` con valore `{ counter }`: ogni scrittura di un account fLite lo incrementa dentro la propria transazione, per far rispettare l'unicità di email e partita IVA (non c'è indice univoco sulla collection del legacy).

Un secondo tipo di documento di blocco, chiave `CATALOG_LOCK:<groupId>` (passo C7), con valore `{ owner, expiresAt }` (`owner` stringa esadecimale generata per ogni presa, `expiresAt` Date): è il **blocco con scadenza**, calcolato sull'orologio del database (`$$NOW`), del catalogo di un gruppo, condiviso tra la sincronizzazione dei tabacchi e l'importazione XLSX, anche tra istanze del server. Si crea o si riprende (se `expiresAt` è passata) con una scrittura condizionata atomica sull'indice univoco `key_1`, si rinnova prima della transazione e si cancella a fine operazione solo se `owner` è lo stesso; scade da sé dopo 15 secondi più 3 minuti. È sempre assente quando nulla è in corso e non va letto né modificato a mano.

## accounts — account dell'app fLite (database `<env>_flite_common`, collection del legacy)
Collection **del server legacy di fLite**, nel database `<prefisso><env>_flite_common` del cluster common, `legacy-write` con campi propri (`FLITE_ACCOUNTS_OWNED_FIELDS`): il backend ne legge i campi elencati sotto e scrive documenti nuovi interi (creazione) e le sole foglie `companies.0.*` e `companies.0.stores.0.*` più i campi di primo livello (modifica); **nessun indice, validatore o `$jsonSchema`** creato dal backend. `password` (HMAC-SHA512 esadecimale col pepper, formato debole del legacy) e `sessions` (sessioni dell'app) non si leggono mai né si mostrano; `sessions` non si aggiorna mai (solo `[]` alla creazione).
- `_id`; `id` (UUID dell'account); `dealerId` (ObjectId del dealer, a volte testo di 24 cifre esadecimali minuscole; assente, `null` o qualsiasi altro valore, maiuscole comprese, = senza rivenditore); `name`, `surname`, `email` (minuscola), `password`, `sessions[]`; `status` (booleano, attivo), `demo` (booleano: gli account demo non si fatturano); `subscriptionExpiration` (Date, per i nuovi account il 31 dicembre dell'anno di creazione 23:59:59.999 UTC); `createdAt` (Date: data di attivazione ai fini della fatturazione), `updatedAt` (a volte testo ISO), `updateDate` (Date, scritta dal backend a ogni modifica).
- `companies[]`: `{ id, companyName, vatNumber (11 cifre), fiscalCode, address, zipCode, city, provinceId, stores[] }`; `stores[]`: `{ id, companyId, name, address, zipCode, city, provinceId, email, phone, sectors[] }` con `sectors` tra `Retail`, `Beauty & Wellness`, `Food & Beverage`, `Servizi`, `Altro`. Il backend usa solo la prima azienda e il suo primo negozio.
- Lettura tollerante: campi mancanti, date come testo ISO, `dealerId` come testo. Il filtro per rivenditore accetta entrambe le forme di `dealerId`.

## billingClosures — chiusure della fatturazione per rivenditore
Realizzata (passo 9-ter/4), collection `new` del common. Un documento per chiusura e per rivenditore: `{ _id, kind, period, dealerId, dealerName, prices, activations: { lines, totals }, renewals: { lines?, totals }, closedAt, closedBy }`.
- `kind` `renewalBase` (periodo `AAAA`: il parco del rivenditore al 31 dicembre dell'anno prima, con le righe dei rinnovi) o `month` (periodo `AAAA-MM`, il **mese della fattura**: le righe delle attivazioni del mese precedente e **solo i totali** dei rinnovi, le cui righe stanno nella base dell'anno). `dealerId` è `null` per i gruppi senza rivenditore.
- `prices`: il listino **effettivo** applicato al rivenditore (listino con le sue personalizzazioni sopra), fino a 60 piani.
- Riga: `{ groupId, groupName, companyId, companyName, placeId, placeName, activatedAt, plan, items: [{ key, quantity, unitCents|null, amountCents }], monthlyCents, months, amountCents, flags }` (`flags` tra `unpricedPlan`, `activationDateFromId`, `expired`, `groupSuspended`, `companyDisabled`); al più **5000 righe** per documento (limite di 16 MB), oltre `409`. Totali delle attivazioni `{ places, monthlyCents, amountCents, projection12Cents, anomalies }`, dei rinnovi `{ places, annualCents, instalmentCents, anomalies }` (`anomalies`: i punti vendita esclusi perché l'azienda manca o è nel cestino).
- Indice: `kind_1_period_1_dealerId_1` **univoco**. Righe e importi non cambiano più dopo la scrittura; riaprire un mese o sbloccare una base cancella i documenti.

## sessions — sessioni del backoffice
Realizzata (passo 3A): un documento per famiglia di sessione. `_id` (id esposto della sessione), `userId`, `accessTokenHash` (SHA-256 del token corrente, univoco), `accessExpiresAt`, `refreshTokenHash` (corrente, univoco), `previousRefreshHashes` (ultimi 50 hash ruotati, per rilevare il riuso), `rotatedAt`, `refreshExpiresAt` (inattività), `familyExpiresAt` (durata massima), `createdAt`, `lastUsedAt`, `userAgent`, `ip`, `revokedAt`, `revokeReason` (anche `dpopUnbound` e `dpopKeyMismatch`, D-33), `jkt` (impronta RFC 7638 della chiave del browser legata al login, D-33: non cambia alle rotazioni, mai esposta; assente nelle sessioni precedenti, revocate al primo uso), `expiresAt` (TTL = fine famiglia + 1 giorno), `statsUmUntil` (scadenza dell'elevazione della modalità UM delle statistiche, passo ST4: assente o `null` senza elevazione; sopravvive alle rotazioni, muore con la sessione). Indici: `accessTokenHash_1` e `refreshTokenHash_1` univoci, `previousRefreshHashes_1`, `userId_1_revokedAt_1`, TTL `expiresAt_1`.

## storeActivationCodes — codici di attivazione dei server di punto vendita
Realizzata (passo 7C, D-24), collection `new` del common (nuova, non condivisa col legacy). Un documento per codice **ancora da scambiare**, al più uno per punto vendita: `_id`, `groupId`, `companyId` (al momento della creazione, solo informativo), `placeId`, `codeHash` (SHA-256 esadecimale del codice normalizzato: mai il codice), `createdBy` (`{ userId, role: 'PSA' | 'D' }`), `createdAt`, `expiresAt` (24 ore di default). Indici: `codeHash_1` **univoco**, `placeId_1` **univoco** (la creazione è un `replaceOne` con upsert), `expiresAt_1` **TTL** (`expireAfterSeconds: 0`; il TTL è pigro, quindi la scadenza si controlla sempre anche nella query). Il documento si cancella allo scambio (`findOneAndDelete` atomico).

## storeKeys — chiavi di negozio
Realizzata (passo 7C, D-24), collection `new` del common. Un documento per chiave di un punto vendita, **al più una attiva per punto vendita**: `_id` (il `keyId` esposto), `groupId`, `placeId` (fissi per tutta la vita della chiave; **nessun `companyId`**: un punto vendita può cambiare azienda, quindi si rilegge dal punto vendita a ogni richiesta), `keyHash` (SHA-256 esadecimale di `fc_sk_…`: mai la chiave), `keyHint` (i primi 4 caratteri del corpo, per riconoscerla), `status` (`active` | `revoked`), `activatedAt`, `activatedBy` (`{ userId, role }` di chi ha generato il codice), `installation` (`{ userAgent, appVersion, platform }` dichiarati dall'app allo scambio, ripuliti e troncati a 200 caratteri, `null` se mancanti), `activationIp`, `lastSeenAt` (al più una volta al minuto), `lastSeenIp`, `lastSeenUserAgent` (IP in chiaro come per le sessioni), `revokedAt`, `revokedBy` (`{ kind: 'user', userId, role }` | `{ kind: 'system' }` | `null`), `revokeReason` (`revoked`, `replaced`, `placeTrashed`, `placeDeleted` | `null`) e, **solo sulle revocate**, `purgeAt` (`revokedAt` + 365 giorni). Indici: `keyHash_1` **univoco**; `placeId_1_active` **univoco parziale** (`partialFilterExpression: { status: 'active' }`: la regola "una sola chiave attiva" la garantisce il database); `groupId_1_placeId_1_activatedAt_-1` (storico del punto vendita); `purgeAt_1` **TTL** (le attive non hanno `purgeAt` e non scadono mai). Il documento del punto vendita non contiene nulla della chiave e la duplicazione di un punto vendita non la copia.

## storeChannels — segnale e posizione degli eventi dei punti vendita
Realizzata (passo OP1, D-39), collection `new` del common. Un documento per punto vendita: `_id` (il `placeId`), `groupId`, `lastSeq` (ultimo `seq` annunciato dopo il commit: è un **segnale**, il valore autoritativo è `store_event_counters` nel database del gruppo), `ackedSeq` e `ackedAt` (ultimo `seq` che il negozio ha confermato di aver salvato; cresce soltanto, salvo il riallineamento dopo il ripristino di un backup), `seenAt` (ultima lettura degli eventi da parte del negozio, arrotondata a 30 s: è la prova che è in linea, lo stream non la scrive), `generation` (cresce a ogni apertura dello stream e a ogni revoca della chiave: vale solo la connessione con la generazione corrente) e `connection` (`{ id, instanceId, openedAt }` o `null`; dopo un crash resta vecchia, quindi è solo informativa). `capabilities` (passo PG4, array di testi, assente vale `[]`): le capacità che il server di punto vendita ha dichiarato (oggi solo `tablePayments`, che dice che accetta pagamenti dei tavoli dalle integrazioni); si **azzera** (`[]`) a ogni attivazione e a ogni revoca della chiave di negozio, come `connection`, perché appartiene alla chiave che finisce: il server successivo le dichiara di nuovo; **la route che le scrive è il passo PG5**, finora nessun documento le ha. Osservata da ogni processo con **un** change stream su `lastSeq` e `generation` (passo OP2). Nessun dato personale. Nessun indice oltre `_id`. Scrittura solo da `backend/src/modules/store-events/`.

## apiKeys — chiavi delle API pubbliche
Realizzata (passo 9A), collection `new` del common. Un documento per chiave, **più chiavi per gruppo**, ognuna con i propri permessi, restrizioni e limiti: `_id` (il `id` esposto), `groupId`, `name` (1–100 caratteri), `prefix` (i primi 12 caratteri della chiave, `fc_pk_` e sei più, per riconoscerla), `hash` (SHA-256 esadecimale di `fc_pk_…`: **mai la chiave**), `permissions` (`places:read`, `companies:read`, `catalog:read`, `catalog:write`: il catalogo pubblico, almeno uno, senza ripetizioni; `catalog:write` dal 2026-11-24, nessuna modifica di struttura), `restrictions` (`{ companyIds, placeIds }`, ciascuno un elenco di al più 100 id o `null`), `rateLimitPerMinute` (1–6000), `dailyQuota` (1–10 000 000), `expiresAt` (data o `null`), `status` (`active` | `revoked`), `revokedAt`, `revokedBy` (`{ userId, role }` | `null`), `createdAt`, `createdBy` (`{ userId, role: 'PSA' | 'D' }`), `lastUsedAt` (al più una volta al minuto). Una chiave revocata resta per lo storico: non c'è cancellazione. Indici: `hash_1` **univoco** (la ricerca di ogni richiesta), `groupId_1_createdAt_-1` (elenco e conteggio delle attive).

## mcpTokens — token personali del server MCP
Realizzata (passi ST11–ST12, D-36), collection `new` del common, senza validatore (D-32). Un documento per token di un utente SA, **solo l'hash**: `_id` (il `id` esposto), `userId` (il proprietario; **il gruppo non si memorizza**: a ogni richiesta l'utente si rilegge), `name` (1–60 caratteri), `hash` (SHA-256 esadecimale di `fc_mcp_…`: **mai il token**), `prefix` (`fc_mcp_` e 4 caratteri, per riconoscerlo: non segreto), `scope` (passo ST23c: `mcp:stats` oppure `mcp:stats mcp:customer-trends`, scelto **esplicitamente** alla creazione; **un documento senza il campo vale `mcp:stats`**, nessuna migrazione dei dati: i token esistenti non prendono mai lo scopo dei clienti), `createdAt`, `expiresAt` (7, 30 o 90 giorni dalla creazione), `lastUsedAt` (`null` finché non usato; scritto **al più una volta al minuto**, fuori dal percorso della risposta), `revokedAt` e `revokedReason` (`null` se vivo; motivi: `revokedByOwner`, `passwordChanged`, `passwordReset`, `roleChanged`, `scopeChanged`, `statusChanged`, `permissionsChanged`, `userTrashed`, `logoutAll`, `groupSuspended`, `groupTrashed`), `createdBySessionId` (la sessione che lo ha creato: solo traccia), `credentialFingerprint` (SHA-256 dell'hash legacy o scrypt della password al momento della creazione: serve a riconoscere un cambio di password fatto senza i nostri hook, D-11; mai nelle risposte), `slot` (0–9, **presente solo finché il token è vivo**: lo toglie la revoca e lo libera la creazione successiva se il token è scaduto) e `purgeAt` (fine del token, o revoca, più 90 giorni).
Indici (creati con gli altri, idempotenti): `hash_1` **univoco** (la ricerca di ogni richiesta a `/mcp`); `userId_1_revokedAt_1_expiresAt_1` (elenco, revoca di tutti, conteggio dei vivi); `userId_1_slot_1` **univoco parziale** (`slot` esistente): garantisce **al più 10 token vivi per utente** anche con creazioni concorrenti; `purgeAt_1` **TTL** (`expireAfterSeconds: 0`: il TTL è pigro e la scadenza si controlla sempre anche nella query). Un utente eliminato per sempre perde i suoi documenti (anche lo strumento `purge-trashed-groups`). Scrittura solo dal backend (creazione, revoca del proprietario, revoca di massa con le sessioni, `lastUsedAt`).

## mcpOAuthClients — client registrati dinamicamente (OAuth 2.1 dell'MCP)
Realizzata (passo ST13, D-36), collection `new` del common, senza validatore (D-32). Un documento per client **pubblico** registrato con `POST /oauth/register` (solo indirizzi di ritorno di Claude, `doc/Security-Model.md` §11-ter.7): `clientId` (192 bit casuali in base64url: **l'identificativo esposto**, non c'è `_id` esposto), `clientName` (il nome **dichiarato**, ripulito, al più 100 caratteri, mai verificato), `redirectUris` (da 1 a 3 indirizzi, ciascuno di al più 2 KB, esattamente quelli ammessi dalla configurazione al momento della registrazione), `createdAt`, `lastUsedAt` (`null` finché nessun collegamento lo usa; si rinnova a ogni consenso, scambio del codice e uso di un collegamento vivo) e `purgeAt` (creazione più **24 ore** se mai usato; ultimo uso più **90 giorni** dopo). **Nessun segreto e nessun altro metadato** (`logo_uri`, `client_uri`, `tos_uri`, `policy_uri` e ogni campo sconosciuto sono scartati alla registrazione e non si memorizzano).
Indici: `clientId_1` **univoco** (la ricerca di ogni richiesta di autorizzazione e di token); `purgeAt_1` **TTL** (`expireAfterSeconds: 0`; il TTL è pigro: `purgeAt` si controlla sempre anche nella query). Scrittura solo dal backend (registrazione e `lastUsedAt`).

## mcpOAuthRequests — richieste di autorizzazione in attesa del consenso
Realizzata (passo ST13), collection `new` del common, senza validatore. Un documento per richiesta di `GET /oauth/authorize` valida, **a un solo uso**: `idHash` (SHA-256 dell'identificativo `fc_mrq_` + 43 caratteri: **mai l'identificativo**, che viaggia solo nel frammento dell'URL della pagina di consenso), `clientId`, `redirectUri` (esattamente quello presentato, già verificato), `state` (`null` o il valore del client, al più 512 caratteri ASCII stampabili), `codeChallenge` (43 caratteri base64url, `S256`), `scope` (`mcp:stats` o `mcp:stats mcp:customer-trends`: quello **chiesto** dal client, passo ST23c), `resource` (`<base>/mcp`), `createdAt`, `expiresAt` (**10 minuti**), `status` (`pending` | `decided`: il passaggio è atomico, una sola decisione prende la richiesta) e `purgeAt` (scadenza più 1 ora). Nessun utente: la richiesta non è di nessuno finché qualcuno non la decide.
Indici: `idHash_1` **univoco**; `purgeAt_1` **TTL**. Scrittura solo dal backend (autorizzazione e consenso).

## mcpOAuthGrants — collegamenti OAuth (codice, access e refresh token)
Realizzata (passo ST13), collection `new` del common, senza validatore. Un documento per **collegamento** che un utente SA ha approvato (il codice, l'access token e il refresh token correnti di un client): `_id` (il `id` esposto nel profilo), `userId` (il proprietario; **il gruppo non si memorizza**: a ogni richiesta l'utente si rilegge), `clientId`, `clientName` (copia del nome dichiarato), `redirectUri` (quello dell'autorizzazione: lo scambio del codice deve presentare esattamente lo stesso), `codeChallenge`, `resource`, `scope` (`mcp:stats` o `mcp:stats mcp:customer-trends`: quello che l'utente ha **dato** al consenso, passo ST23c; un documento senza il campo vale `mcp:stats`), `createdAt`, `expiresAt` (**fine assoluta**: creazione più 30 giorni), `codeHash` (SHA-256 del codice `fc_mac_…`), `codeExpiresAt` (60 secondi), `codeUsedAt` (`null` finché non scambiato: un codice rivisto è un riuso), `accessHash` e `accessExpiresAt` (SHA-256 dell'access token `fc_moa_…` corrente e fine: 1 ora o il resto del collegamento; `null` prima dello scambio), `refreshHash` (SHA-256 del refresh token `fc_mor_…` corrente), `previousRefreshHashes` (gli hash dei refresh già ruotati, **dal più vecchio**, al più 1.000, per riconoscere il riuso; mai restituiti), `rotatedAt` (ultima rotazione, `null` se mai), `lastUsedAt` (al più una volta al minuto), `revokedAt` e `revokedReason` (`null` se vivo; motivi: `revokedByOwner`, `revokedByClient`, `codeReuse`, `refreshReuse`, `codeExpired`, `sessionRevoked`, e i motivi delle sessioni: `passwordChanged`, `passwordReset`, `roleChanged`, `scopeChanged`, `statusChanged`, `permissionsChanged`, `userTrashed`, `logoutAll`, `groupSuspended`, `groupTrashed`), `createdBySessionId` (la sessione che ha approvato: solo traccia), `credentialFingerprint` (impronta della password al consenso, come per `mcpTokens`: mai nelle risposte), `slot` (0–9, **presente solo finché il collegamento è vivo**) e `purgeAt` (fine del collegamento, o revoca, più 90 giorni). **Mai un segreto, solo hash.**
Indici: `codeHash_1` **univoco**; `accessHash_1` e `refreshHash_1` **univoci parziali** (`$type: string`: un collegamento li ha solo dopo lo scambio); `previousRefreshHashes_1` (multichiave: distingue un refresh già ruotato da uno sconosciuto); `userId_1_revokedAt_1_expiresAt_1` (elenco, revoca di tutti, conteggio dei vivi); `userId_1_slot_1` **univoco parziale** (`slot` esistente): **al più 10 collegamenti vivi per utente garantiti dal database**, anche con consensi contemporanei; `purgeAt_1` **TTL**. Un collegamento scaduto, o il cui codice non fu scambiato in tempo, perde lo `slot` alla creazione successiva. Un utente eliminato per sempre perde i suoi collegamenti (anche `purge-trashed-groups`). Scrittura solo dal backend (consenso, scambio e rotazione, revoche, `lastUsedAt`).

## integrators — integratori di piattaforma (database common, collection nuova, passo PG1a, D-41)
Realizzata (passo PG1a), collection `new` del common, senza validatore (D-32). Un documento per integratore (terzo che chiama `/partner/v1`; Flood Pay è il primo), **registrato solo dal PSA**. La scrivono solo il registro (`/v1/integrators`) e le sue operazioni; nessun segreto: solo chiavi **pubbliche**.
| Campo | Tipo | Note |
|---|---|---|
| `_id` | ObjectId | l'`id` esposto e il `client_id` delle asserzioni |
| `name` | string | 1–100 caratteri |
| `nameKey` | string | il nome in forma NFKC minuscola: **univoco** (due integratori non si distinguono per le maiuscole); non esposto |
| `legalName` | string | 1–200 caratteri |
| `securityContact` | string | e-mail per i problemi di sicurezza |
| `termsVersion`, `termsAcceptedAt` | string, Date | versione dei termini accettata e quando (si aggiorna a ogni cambio di versione) |
| `maxPermissions` | string[] | 1–3 tra `tableBills:read`, `tablePayments:read`, `tablePayments:write`: il massimo che un gruppo può concedere |
| `ipAllowlist` | string[] \| `null` | fino a 20 indirizzi IPv4/IPv6, singoli o con prefisso (`203.0.113.0/24`), senza ripetizioni; `null` = nessuna restrizione |
| `limits` | `{ perMinute, perDay }` \| `null` | limiti propri (1–6000 e 1–10 000 000); `null` = predefiniti della configurazione |
| `status` | `active` \| `suspended` \| `revoked` | `revoked` è definitivo |
| `keys` | array | le chiavi pubbliche, vedi sotto |
| `createdAt`, `createdBy` | Date, `{ userId, role: 'PSA' }` | |
| `updatedAt`, `updatedBy` | Date, `{ userId, role: 'PSA' }` | |
| `statusChangedAt`, `statusChangedBy` | Date \| `null`, `{ userId, role: 'PSA' }` \| `null` | ultimo cambio di stato; `null` finché non cambia |

Chiave (`keys[]`, ES256 su P-256): `kid` (16 caratteri scelti dal server, il `kid` delle asserzioni), `jwk` (`{ kty: 'EC', crv: 'P-256', x, y }`: solo i quattro membri pubblici, coordinate di 32 byte in base64url canonico, punto sulla curva), `thumbprint` (impronta RFC 7638), `createdAt`, `expiresAt` (obbligatoria, **al più 730 giorni** dopo la creazione) e `revokedAt` (`null` se non revocata). **Al più 2 chiavi attive** (non revocate né scadute) insieme, garantito da un aggiornamento condizionale; la stessa impronta non si registra due volte tra le attive.
Indici: `nameKey_1` **univoco**; `status_1_createdAt_-1` (il registro per stato, dal più recente).

## integratorGrants — consensi dei gruppi agli integratori (database common, collection nuova, passo PG1a)
Realizzata (passo PG1a), collection `new` del common, senza validatore. Un documento per consenso: ciò che **un gruppo** concede **a un integratore**. Lo scrive l'SA del gruppo, oppure il PSA o un dealer (nel suo perimetro) per conto del cliente.
| Campo | Tipo | Note |
|---|---|---|
| `_id` | ObjectId | l'`id` del consenso |
| `integratorId`, `groupId` | ObjectId | |
| `permissions` | string[] | 1–3, sottoinsieme del massimo dell'integratore **al momento della scrittura**: il massimo si rilegge a ogni richiesta e i permessi che valgono sono l'intersezione |
| `placeIds` | ObjectId[] \| `null` | al più 100 punti vendita del gruppo; `null` = tutti, anche futuri. I punti vendita nel cestino non valgono mai (si rileggono a ogni richiesta) |
| `status` | `active` \| `revoked` | un consenso revocato resta per la storia e non lavora più |
| `grantedBy`, `updatedBy`, `revokedBy` | `{ userId, role: 'PSA' \| 'D' \| 'SA', onBehalf }` (`revokedBy` anche `null`) | `onBehalf` = `true` quando PSA o dealer hanno agito per il gruppo (con la password richiesta di nuovo) |
| `grantedAt`, `updatedAt`, `revokedAt` | Date (`revokedAt` anche `null`) | |
| `acknowledgedAt` | Date \| `null` | passo PG1b: quando l'SA ha visto il consenso. `null` finché un consenso creato, modificato o revocato per conto dell'SA (PSA, dealer) non è confermato; l'istante della scrittura quando agisce l'SA (a ogni modifica o revoca si riscrive: `null` se per conto, altrimenti ora). **Un documento senza il campo vale già visto** (nessuna migrazione, `$type: 'null'` non lo seleziona tra quelli in attesa; letto, il campo assente vale `updatedAt`). Si imposta con una scrittura condizionata a `acknowledgedAt` `null` |

Indici: `integratorId_1_groupId_1_active` **univoco parziale** (`status: 'active'`): **un solo consenso attivo per integratore e gruppo, garantito dal database**; `groupId_1_createdAt_-1` (elenco del gruppo); `integratorId_1_status_1` (i consensi attivi di un integratore, per `GET /partner/v1/me`; al più 200 per integratore).

## integratorTokens — token di accesso degli integratori (database common, collection nuova, passo PG1a)
Realizzata (passo PG1a), collection `new` del common, senza validatore. Un documento per token `fc_iat_…`, **solo l'hash**: `_id` (SHA-256 esadecimale del token: **mai il token**), `integratorId`, `kid` (la chiave la cui asserzione l'ha fatto nascere: se la chiave si revoca o scade il token smette di valere), `jkt` (impronta RFC 7638 della chiave della prova DPoP a cui il token è legato; confronto a tempo costante), `createdAt`, `expiresAt` (**5 minuti** dopo la creazione). Nessun refresh. Indici: `expiresAt_1` **TTL** (`expireAfterSeconds: 0`; il TTL è pigro, la scadenza si controlla sempre anche nel codice); `integratorId_1_kid_1` (cancellazione dei token di una chiave o di un integratore alla revoca o alla sospensione). Scrittura solo dal backend (token endpoint e operazioni del registro).

## integratorAssertionJtis — asserzioni già usate (database common, collection nuova, passo PG1a)
Realizzata (passo PG1a), collection `new` del common, senza validatore. Un documento per asserzione `private_key_jwt` **verificata**: `_id` = `<integratorId esadecimale>|<jti>` (l'unicità dell'`_id` fa rifiutare il secondo uso: un'asserzione vale una volta sola), `integratorId`, `expiresAt` (la fine dell'asserzione, al più 60 secondi dopo l'emissione: il documento serve solo finché l'asserzione potrebbe essere ancora accettata). Indice: `expiresAt_1` **TTL** (`expireAfterSeconds: 0`). Si scrive solo dopo la verifica della firma e dei tempi, così chi non possiede la chiave non riempie la collection. Nessun dato personale, nessun segreto.

## tableQrKeys — chiavi dei QR dei tavoli (database common, collection nuova, passo PG2)
Realizzata (passo PG2), collection `new` del common, senza validatore (D-32). Sta nel common perché un codice deve **trovare il gruppo** da solo. Un documento per chiave: la chiave `K` con cui si calcolano i QR dei tavoli di **un punto vendita** (regola in `doc/Tasks.md` §9-quattuorvicies.3-quinquies, implementazione in `doc/Technical-Guide.md` §21.9). Le chiavi revocate restano per la storia e non lavorano più.
| Campo | Tipo | Note |
|---|---|---|
| `_id` | ObjectId | |
| `kid` | string | identificativo **pubblico**, 8 byte casuali in base64url (11 caratteri); è nel codice di ogni QR e trova la chiave; **univoco** |
| `groupId`, `placeId` | ObjectId | gruppo e punto vendita della chiave |
| `secret` | `{ v, kekId, iv, tag, data }` | il segreto `K` (32 byte casuali) cifrato a riposo con **AES-256-GCM** sotto la chiave `TABLE_QR_KEK`; ogni campo binario in base64url (`iv` 12 byte, `tag` 16, `data` 32); `v` = `1`; `kekId` = l'id della KEK che l'ha cifrato (`TABLE_QR_KEK_ID`, o quello della precedente). AAD = `flood-table-qr-key:v1\|<kid>\|<groupId esadecimale>\|<placeId esadecimale>`: una copia spostata su un altro documento non si decifra più. **Mai in chiaro, mai nei log, mai in una risposta** salvo `GET`/`POST /v1/store-context/table-qr` in modalità `dynamic` |
| `gens` | oggetto `{ <tableId>: intero ≥ 0 }` | generazione di ogni tavolo **ristampato** (un tavolo che non c'è vale 0); al più **1000** tavoli per chiave (`MAX_TABLE_QR_GENERATIONS`, il tetto dei tavoli di un punto vendita). Si incrementa con `$inc` atomico da `POST …/tables/{tableId}/regeneration`. Il `tableId` è anche il nome di un campo: per questo è `^[A-Za-z0-9_-]{1,64}$` (niente punto né `$`). **Si legge sempre senza prototipo**: i numeri validi (interi ≥ 0) entrano in un oggetto `Object.create(null)` e il valore si prende solo con `Object.hasOwn`, così un tavolo chiamato `__proto__`, `constructor` o `toString` è un nome come un altro e non legge mai da `Object.prototype`. Qualunque altro valore memorizzato vale 0 |
| `status` | `active` \| `revoked` | |
| `createdAt` | Date | |
| `createdBy` | `{ kind: 'user' \| 'store', id }` | l'utente, o l'id della chiave di negozio se l'ha creata la cassa (`POST /v1/store-context/table-qr/key`) |
| `rotatedAt` | Date \| `null` | quando questa chiave è nata da una **rotazione** della precedente; `null` per una chiave che non ne ha sostituite |
| `secretDelivered` | Date \| `null` | la prima volta che il segreto è stato dato al server di un punto vendita (`GET`/`POST /v1/store-context/table-qr` in `dynamic`); `null` finché non è mai uscito. Un punto vendita in `static` con `secretDelivered` non nullo riceve `rotationAdvised: true`. Un documento senza il campo vale `null`. Si imposta con una scrittura condizionata, una volta sola |
| `revokedAt`, `revokedBy` | Date \| `null`, `{ kind, id }` \| `null` | rotazione |

Indici (`db/table-qr-schema.ts`, `TABLE_QR_KEYS_INDEXES`, registro in `db/collections.ts`): `kid_1` **univoco** (la risoluzione di un codice parte da qui); `groupId_1_placeId_1_active` **univoco parziale** (`partialFilterExpression: { status: 'active' }`): **una sola chiave attiva per punto vendita, garantita dal database**, e una chiave revocata lascia posto a quella nuova. Ogni lettura filtra per `status: 'active'` o per `kid`, con `maxTimeMS`.

Scritture: creazione `findOneAndUpdate` con `upsert` e `$setOnInsert` sul filtro della chiave attiva (due richieste insieme creano una chiave sola e ricevono la stessa; l'errore di chiave duplicata di un secondo upsert si risolve rileggendo); **rotazione** in una transazione (la chiave attiva diventa `revoked` con `revokedAt` e `revokedBy`, ne nasce una nuova con `rotatedAt`); **rinnovo della cifratura** quando la KEK cambia (`secret` riscritto sotto la KEK corrente con un aggiornamento condizionato a `secret.kekId` letto, per due richieste insieme senza danno). Si cancellano con il gruppo (`purge-trashed-groups`, non contate: sono contabilità).

**Lettura del punto vendita per i QR (passo PG2).** `modules/table-qr` legge dalla copia del gruppo del punto vendita (stesse garanzie di `readOrderingPlace`: perimetro del chiamante, punto vendita nel cestino = non trovato) solo `name`, `integrations.floodPay.status`, `integrations.floodPay.qrCodePayment.status`, `integrations.floodPay.qrCodePayment.type` e le sale con i loro tavoli (`rooms[].id`, `name`, `tables[].id`, `name`); una sala o un tavolo senza id `^[A-Za-z0-9_-]{1,64}$` è tralasciato, e i tavoli sono al più 1000. `type` diverso da `dynamic` vale `static`.

## tablePaymentRefs — dove vive un pagamento dei tavoli (database common, collection nuova, passo PG4)
Realizzata (passo PG4), collection `new` del common, senza validatore (D-32). Un documento per pagamento dei tavoli degli integratori di piattaforma: `{ _id: <id del pagamento>, groupId, placeId, integratorId, createdAt }`. Serve perché un'operazione che nomina **solo l'id del pagamento** (conferma, annullo, lettura) trovi il gruppo: il pagamento vero sta nel database del gruppo (`table_payments`). Scritto quando si fa la trattenuta (`$setOnInsert` con upsert, idempotente; si toglie se la transazione non si conclude), mai modificato. **Nessun dato personale.**
| Campo | Tipo | Note |
|---|---|---|
| `_id` | ObjectId | l'id del pagamento (quello di `table_payments`) |
| `groupId`, `placeId`, `integratorId` | ObjectId | gruppo, punto vendita e integratore del pagamento |
| `createdAt` | Date | |

Indici (`db/table-payments-schema.ts`, `TABLE_PAYMENT_REFS_INDEXES`): `groupId_1` (eliminazione del gruppo e gruppi di un integratore), `integratorId_1_groupId_1` (rilascio delle trattenute di un integratore la cui autorizzazione finisce). Eliminata con il gruppo (`purge-trashed-groups`, non contata).

## tablePaymentProviders — riferimenti degli incassi dei pagamenti dei tavoli (database common, collection nuova, passo PG4)
Realizzata (passo PG4), collection `new` del common, senza validatore. Un documento per `providerReference` (il riferimento che l'integratore dà alla conferma): `{ integratorId, providerReference, paymentId, groupId, createdAt }`. L'indice **univoco** `(integratorId, providerReference)` fa sì che un incasso presso il provider appartenga a **un solo** pagamento dell'integratore, **tra tutti i gruppi** (per questo è nel common e non nel gruppo). Scritta dalla conferma (si restituisce se la conferma non si conclude), non modificata. Un secondo indice, `groupId_1`, serve all'eliminazione del gruppo, con cui i documenti si cancellano (`purge-trashed-groups`, non contati).

## idempotencyKeys — chiavi di idempotenza
Realizzata (decisione del 2026-11-13), collection `new` del common senza validatore: `{ _id, principal (id dell'utente, esadecimale; `store:<id della chiave di negozio>` o `apikey:<id della chiave pubblica>` per le chiavi), route (metodo e percorso concreto), key (UUID minuscolo), bodyHash (SHA-256 esadecimale del JSON canonico del body), state (`inProgress`/`done`), response? ({ status, body, location, etag }), createdAt, expiresAt }`. Indici: **univoco** `principal_1_route_1_key_1` e TTL `expiresAt_1` (`expireAfterSeconds: 0`); `expiresAt` è 5 minuti per una richiesta in corso e 24 ore dalla fine per una finita. Contiene le risposte delle creazioni idempotenti (aziende, punti vendita, duplicazione), già senza credenziali.

## rateLimits — contatori a finestra fissa
`_id` = `<bucket>:<SHA-256 hex della chiave>:<inizio finestra in secondi>` (username e IP mai in chiaro), `count`, `expiresAt` (fine finestra + 60 s). Indice TTL `expiresAt_1`. Realizzata (passo 2C).

## apiUsage — conteggio d'uso delle API pubbliche
Realizzata (passo 9A), collection `new` del common: una riga per chiave, **giorno UTC** e route, scritta a blocchi (ogni 30 secondi, al raggiungimento del tetto di memoria e allo spegnimento) con `$inc` e upsert: `keyId`, `groupId`, `day` (`YYYY-MM-DD`), `route` (`<METODO> <pattern della route>`, per esempio `GET /public/v1/places/:placeId`: mai il percorso concreto), `calls` (ogni richiesta di una chiave valida, anche rifiutata), `errors4xx` (risposte `4xx` diverse da `429`), `errors5xx`, `rateLimited` (`429` per limite al minuto o quota, della chiave o del gruppo), `aborted` (richieste interrotte dal client prima della fine della risposta, contate anche in `calls`), `expireAt` (fine del giorno più 400 giorni). Indici: `keyId_1_day_1_route_1` **univoco**, `expireAt_1` **TTL**. Le richieste con una chiave sconosciuta o rifiutata non si contano. Nessuna quota mensile.

## activityEvents — registro delle attività (sostituisce `auditLog`)
Realizzata (passo 2C, decisione dell'utente del 2026-11-01; rinominata `activityEvents`, senza validatore del database, la vecchia `activityLog` è abbandonata): un'unica collection per scritture sui dati, eventi di sicurezza ed errori. La collection `logs` del legacy resta intatta.
| Campo | Tipo | Note |
|---|---|---|
| `at` | Date | |
| `category` | `data` \| `security` \| `error` | |
| `action` | string | da catalogo, es. `user.updated`, `group.crossAccess`, `request.failed`, `store.keyRevoked` (`crm.customersExported` e `crm.birthdaysExported` (passo ST13b, categoria `data`, `resource.type` `crm`: `metadata` `format`, `rows`, `complete` e `filters`, i soli **nomi** dei filtri usati, mai un valore, un nome o un id di cliente; passo ST13c, categoria `data`: `crmTag.created|updated|deleted` e `crmSegment.created|updated|deleted` con `kind`, `mode` e `fields` (i soli nomi dei campi cambiati, mai una condizione o un valore), `crm.tagLibraryAdded` e `crm.segmentLibraryAdded` con `codes`, `added`, `skipped`, `crm.customerTagged` e `crm.customersTagged` con `tagIds`, `added`, `removed`, `customers`, `applied`, `notFound`, `skipped` e, solo per `crm.customersTagged`, `complete` (`false` se un blocco è fallito dopo che altri erano stati applicati), mai un cliente); eventi `store.*` del passo 7C: solo id, `keyHint` e motivi, mai codici né chiavi; eventi `apiKey.created`/`updated`/`revoked` del passo 9A: categoria `security`, risorsa `apiKey`, metadati `name`, `keyHint` (i sei caratteri dopo `fc_pk_`: il registro oscura ogni testo che inizia come una chiave) e, per l'aggiornamento, `fields` con i nomi dei campi cambiati, mai la chiave) |
| `outcome` | `success` \| `failure` \| `denied` | |
| `actor` | `{ kind: 'user' \| 'anonymous' \| 'system' \| 'store' \| 'apiKey' \| 'integrator', id?, role? }` | `id` obbligatorio per `user` (l'utente), per `store` (l'id della chiave di negozio, passo 7C) e per `apiKey` (l'id della chiave pubblica, passo 9A) e per `integrator` (l'id dell'integratore, passo PG1a) |
| `groupId` | ObjectId | facoltativo |
| `resource` | `{ type, id? }` | facoltativo |
| `changes` | `{ field, before?, after?, redacted?, truncated? }[]` | solo `data`; segreti oscurati |
| `requestId`, `ip` | string | |
| `metadata` | oggetto | chiavi ammesse per azione, massimo 20 valori scalari |
| `error` | `{ name, message, stack }` | solo per `client.error` (errori JavaScript del backoffice): messaggio fino a 300 caratteri, prime 10 righe dello stack di massimo 300 caratteri, redatti |
| `expiresAt` | Date | TTL: 365 giorni per `data` e `security`, 90 per `error` |
Indici: `at_-1__id_-1`, `groupId_1_at_-1__id_-1`, `actor.id_1_at_-1__id_-1`, `category_1_at_-1__id_-1` (ordinamento del monitor senza ordinamento in memoria), `requestId_1`, TTL `expiresAt_1`. Gli indici precedenti senza `_id` vengono rimossi all'avvio dopo la creazione dei nuovi.

## files — immagini del gruppo (database del gruppo, solo originale)
Le immagini del Media Manager. Collection `legacy-write` del database del gruppo (`FILES_OWNED_FIELDS`): in questo passo (6B) il backend **inserisce documenti interi** con l'upload e li legge; non modifica documenti esistenti (modifica di `alt`/`title`, cestino ed eliminazione arriveranno con il dominio media). **Nessuna copia nel common** (D-20 riguarda solo `companies` e `places`). **Nessun indice**: il legacy non ne crea e `ensureIndexes` non ammette indici sui database dei gruppi.

| Campo | Tipo BSON | Valore nell'upload |
|---|---|---|
| `_id` | ObjectId | nuovo |
| `groupId` | ObjectId | gruppo dell'URL (accesso verificato) |
| `basename` | string | `<slug>-<8 esadecimali>.<jpg\|png\|webp>`, anche nome dell'oggetto |
| `name` | string | nome originale senza estensione (ripulito, al più 150 caratteri) |
| `extension` | string | `jpg`, `png` o `webp` (dal formato reale) |
| `dirname` | string | `/media/image` |
| `type` | string | `image` |
| `mimetype` | string | `image/jpeg`, `image/png` o `image/webp` (dal formato reale) |
| `filectime` | double | `Date.now()` in millisecondi |
| `alt`, `title` | string | uguali a `name` |
| `trash` | boolean | `false` |
| `insertDate`, `updateDate` | Date | istante dell'upload |
| `createdBy` | ObjectId | utente che ha caricato l'immagine (chiave **aggiuntiva** di questo backend, decisione dell'utente del 2026-11-13) |
| `companyId` | ObjectId o `null` | azienda proprietaria dell'immagine, `null` per un'immagine di tutto il gruppo (chiave **aggiuntiva**): il CA vede e usa solo le immagini delle proprie aziende; i documenti legacy non hanno la chiave e un CA non li vede |

Chiavi e ordine come nel legacy; `createdBy` e `companyId` seguono `updateDate`; nel cestino il backend scrive anche `trash: true`, `trashDate` (data) e `trashedBy` (id dell'utente), tolti al ripristino (un'immagine cestinata dal legacy ha solo `trash: true`); durante l'eliminazione definitiva il backend scrive anche `deletingAt` (data, **campo solo del nuovo backend**, che il legacy ignora) insieme a un nuovo `updateDate`, e lo toglie se l'immagine rientra nel cestino; un'immagine con `deletingAt` non si ripristina né si modifica. `PATCH` cambia solo `name`, `title`, `alt`, `companyId` e `updateDate` (le copie del descrittore nelle schede non si aggiornano). **Riferimenti** (controllati prima dell'eliminazione definitiva, per id esadecimale o `ObjectId`): `products.medias.images.main|gallery[]._id`, `products_categories` e `products_brands`/`products_departments` (`main`, la categoria anche `icon`), `companies.medias.images.customersAppLogoLight|Dark._id`, `places.medias.images.{logoLight,coverLight,logoKiosk,coverKiosk,productPlaceholderKiosk}._id` (lette dalle copie nel common) e `groups.fidelity.prizeCatalogues[].prizes[].medias.images.main._id`. L'eliminazione definitiva rimuove gli oggetti nominati dal `basename` del documento solo se è un nome semplice (sotto) e nessun altro documento `files` del gruppo nomina lo stesso `basename`; altrimenti elimina il solo documento. Le chiavi sono **additive**: il legacy le ignora (legge solo le chiavi che conosce) e non le tocca. Un documento legacy può mancare di campi (nessuno schema): la lettura è tollerante. Gli oggetti stanno nel bucket in `<groupId>/media/image/<xs|s|m|l|xl>/<basename>` e si raggiungono con `groups.filesHost` (letto, mai scritto: `https` valido, altrimenti nessun URL). **Descrittore nei loghi dell'azienda** (`companies.medias.images.customersAppLogoLight|Dark`): `{ _id (string esadecimale), dirname, basename, extension, filename (= name), mimetype, filectime (double), mmThumb ({}), type ('image'), title, alt }` in quest'ordine. Il backend non si fida di un documento `files`, che il legacy lascia riscrivere a qualunque utente: per un logo la directory è sempre `/media/image`, il `basename` deve essere un nome semplice (un solo segmento, senza `/`, `\`, `..`, `?`, `#`, `%`, caratteri di controllo C0 e C1, caratteri di formato, separatori di riga né punto iniziale), `mimetype` un `image/*` e l'estensione lettere e cifre, altrimenti l'immagine non è utilizzabile (`422`).

## products_departments — reparti del gruppo (database del gruppo)
I reparti che il POS legge senza guardia (`department.tax.value`) e che il backoffice gestisce dal passo C1. Collection `legacy-write` del database del gruppo (`PRODUCTS_DEPARTMENTS_OWNED_FIELDS`): il backend **inserisce documenti interi** (alla creazione del gruppo, uno per aliquota, nel passo 8A; con `POST /v1/groups/{groupId}/product-departments`, passo C1), **modifica** solo i campi posseduti con `$set`/`$unset` (ogni altra chiave del documento resta) ed **elimina** (definitivamente). La collection non si crea prima: nasce con l'inserimento. Nessun indice, come nel legacy (la regola `ensureIndexes` vieta gli indici sulle collection dei gruppi): l'unicità del codice è un controllo applicativo.

| Campo | Tipo BSON | Dati reali (profilo di produzione, 150 gruppi: 351 reparti, 1–8 per gruppo) e valore alla creazione |
|---|---|---|
| `_id` | ObjectId | nuovo |
| `groupId` | ObjectId | solo nei documenti dell'onboarding (chiave **aggiuntiva**: il legacy non la scrive); i reparti creati dalle route non la scrivono e non la toccano |
| `code` | Int32 (anche stringa, Double, `NaN`) | Int32 in 235 documenti, **stringa in 110**, Double `NaN` in 6; nessun codice duplicato nel gruppo. Le route scrivono un Int32 da 1 a 99, unico nel gruppo **per valore numerico**; la lettura è tollerante (stringa di cifre → numero, `NaN`/non numerico/assente → `null`) |
| `tax` | oggetto | sempre `{ id, value, department, description, natura }`: copia dell'aliquota di `groups.taxes` (`value` Int32 se intero, Double altrimenti); il POS legge `tax.value` e `tax.department`. Si **riallinea** quando l'aliquota del gruppo cambia (`updateMany` sui reparti con lo stesso `tax.id`, solo se la copia differisce, con `$set` delle sole cinque chiavi `tax.id`, `tax.value`, `tax.department`, `tax.description`, `tax.natura`: le altre chiavi di `tax` restano) |
| `name`, `description` | oggetti per lingua | `{ it: "Reparto <code>" }` e `{ it: "" }` dall'onboarding; dalle route le lingue del gruppo |
| `noDiscount`, `secondaryFiscalPrinter` | booleani | presenti solo in 65 documenti; assenti = `false`; le route li scrivono sempre nei documenti nuovi |
| `medias` | oggetto | `{ images: {} }`; **nessuna immagine salvata** nei dati reali (`medias.images.images` è un oggetto vuoto lasciato da un bug del vecchio form: non si legge né si tocca). Con la feature `media` l'immagine scelta dalla libreria sta in `medias.images.main` (descrittore come quello dei loghi delle aziende: `_id` testo, `dirname`, `basename`, `extension`, `filename`, `mimetype`, `filectime` Double, `mmThumb: {}`, `type`, `title`, `alt`); se `medias` o `medias.images` mancano o non sono oggetti si scrive il contenitore più piccolo che contiene il percorso |
| `placesAvailability` | array di ObjectId | vuoto o assente in 331 documenti (= tutti i punti vendita); gli elementi sono ObjectId semplici; **assente, `null` o vuoto** vuol dire tutti i punti vendita (e solo questo), ogni altro elemento (anche il testo esadecimale) è anomalo: non è un punto vendita, si conserva e rende la voce di sola lettura per CA e PA |
| `status` | booleano | stato del reparto (`enabled` nell'API); il POS non lo filtra |
| `trash` | booleano | presente in 276 documenti dall'onboarding, **mai letto dal legacy** e mai letto né scritto dalle route |
| `insertDate`, `updateDate` | Date | istante della creazione; `updateDate` si aggiorna a ogni modifica (anche da un riallineamento dell'aliquota) e protegge la scrittura da modifiche concorrenti |

Chiavi che il backend non gestisce restano intatte in ogni modifica. Un reparto con `tax` non oggetto (reparti del codice morto del legacy) si legge con `tax: null`.

## products_brands — marche del gruppo (database del gruppo)
Collection `legacy-write` (`PRODUCTS_BRANDS_OWNED_FIELDS`, passo C1): il backend inserisce documenti interi (`POST /v1/groups/{groupId}/product-brands`), modifica i campi posseduti con `$set`/`$unset` ed elimina. 4 documenti nei dati reali. Nessun cestino, nessun indice.

| Campo | Tipo BSON | Note |
|---|---|---|
| `_id` | ObjectId | |
| `name`, `description` | oggetti per lingua | `name` obbligatorio nella lingua richiesta |
| `placesAvailability` | array di ObjectId | vuoto = tutti i punti vendita (come i reparti) |
| `medias` | oggetto | `{ images: {} }`; immagine in `medias.images.main` come nei reparti |
| `status` | booleano | `enabled` nell'API |
| `insertDate`, `updateDate` | Date | |

I tre interruttori che il vecchio form mostrava (disponibile per cassa, per e-commerce, in evidenza) non erano salvati e non esistono. Una marca è usata da `products.brandId` (ObjectId): non si elimina se un prodotto non cestinato la ha.

## products_attributes — gruppi di attributi (database del gruppo)
Collection `legacy-write` (`PRODUCTS_ATTRIBUTES_OWNED_FIELDS`, passo C1): il backend inserisce documenti interi (`POST /v1/groups/{groupId}/product-attribute-groups`), imposta i campi posseduti con `$set` (la lista `attributes` si sostituisce per intero) ed elimina. 2 documenti nei dati reali. Nessun indice.

| Campo | Tipo BSON | Note |
|---|---|---|
| `_id` | ObjectId | |
| `name` | oggetto per lingua | nome del **gruppo** |
| `attributes` | array di `{ id, name }` | `id` testo generato dal server (32 caratteri esadecimali, 128 bit del CSPRNG, come gli id degli altri elenchi: solo lettere e cifre perché il backoffice del legacy compone `gruppo-attributo` e separa su `-`; gli id già memorizzati, base64url o del legacy, restano validi); `name` oggetto per lingua; al più 200 elementi. Gli elementi con altre chiavi le conservano finché il nome non cambia; gli elementi senza `id` testuale (o non oggetti) non si mostrano e si conservano in coda a ogni sostituzione della lista |
| `insertDate` | Date | **assente** nei gruppi nati dall'upsert del vecchio sistema |
| `updateDate` | Date | |

L'uso dei prodotti: `products.attributes` è un array di testi, gli `id` degli elementi di `attributes`; né un attributo né un gruppo si eliminano se un prodotto non cestinato ne usa uno.

## products_categories — categorie di prodotto (database del gruppo)
Collection `legacy-write` (`PRODUCTS_CATEGORIES_OWNED_FIELDS` e `PRODUCTS_CATEGORIES_OWNED_TREES`, passo C2): il backend inserisce documenti interi nella forma del legacy (`POST /v1/groups/{groupId}/product-categories`), modifica solo i campi posseduti con `$set`/`$unset` ed elimina (definitivamente). Dati reali (150 gruppi): 3.867 categorie, al massimo 101 per gruppo. Nessun indice, nessun cestino (`trash` c'è in 22 documenti, mai usato: non si legge né si scrive).

| Campo | Tipo BSON | Dati reali e scrittura |
|---|---|---|
| `parentId` | ObjectId o `null` | albero; nessun genitore orfano, **cicli in 11 gruppi**. Le route impediscono nuovi cicli; la lettura è tollerante (vedi `doc/API.md`) |
| `name`, `description` | oggetti per lingua | `name` obbligatorio nella lingua richiesta |
| `position`, `productionValue` | Int32 o `null` | `position`: Double (con `NaN`) in 1.098, Int32 in 1.993, `null` in 776; `productionValue`: Double (`NaN`) in 2.602. Le route scrivono Int32 o `null`, mai `NaN`; la lettura rende `null` un `NaN` o un valore non numerico |
| `availability.pos`, `availability.ecommerce` | booleani | `ecommerce` assente in 1.127 documenti (assente = `false`) |
| `noDiscount`, `requiresGreaterAge`, `secondaryFiscalPrinter`, `featured` | booleani | chiavi non sempre presenti (assente = `false`) |
| `backgroundColor`, `textColor` | testo `#RRGGBB` | predefinito `#000000`; il legacy accetta qualunque testo, la lettura rende `null` ciò che non è un colore |
| `integrations.floodOrders`, `.yellgo`, `.leggimenu` | booleani | `integrations` assente in 58 documenti |
| `roomsSettings.endMeal`, `.handheldHidden`, `.percentageFee`, `.printGroup`, `.alwaysFirstExit`, `.notAffiliatedMenu`, `.type` | booleani, numero o `null`, testo | `percentageFee` Int32 se intero, Double con decimali (il legacy usa `parseFloat`); `printGroup` Int32 o `null`; `type` `other`/`food`/`beverage` |
| `tgm.type` | booleano | `tgm` assente in 1.522 documenti |
| `medias.images.main`, `.icon`, `.internalFileName`, `.externalUrl` | descrittore, testo | posseduti per percorso esatto (più i contenitori di ripiego `medias.images` e `medias`); `externalUrl` solo `https`; descrittori come nei loghi delle aziende; il residuo `medias.images.images` non si legge né si tocca; se `medias` o `medias.images` mancano o non sono oggetti si scrive il contenitore più piccolo che contiene il percorso |
| `placesAvailability` | array | **due forme**: elementi `{ id: ObjectId, position: Int32 o null, productionCenterId: testo o null }` (3.535) oppure ObjectId semplici, formato storico (307); vuoto o assente = tutti i punti vendita. Le route scrivono sempre la forma attuale (gli elementi di un punto vendita già presente conservano le loro altre chiavi) e riscrivono il formato storico a ogni salvataggio; elementi anomali si conservano |
| `variants` | array di ObjectId | modificatori: prodotti con `variant.status` vero |
| `variantsCategories` | array di ObjectId | categorie di modificatori |
| `printStations`, `printStationsNoRooms` | mappe `{ "__<placeId>": [idPostazione] }` | possedute come alberi (`PRODUCTS_CATEGORIES_OWNED_TREES`): si scrive o si toglie la voce di un solo punto vendita; le chiavi che non sono `__` e un id si conservano e non si mostrano |
| `status` | booleano | `enabled` nell'API |
| `insertDate`, `updateDate` | Date | `updateDate` protegge la scrittura da modifiche concorrenti |

Riferimenti alla categoria (controllati prima di eliminarla, vedi `doc/API.md`): `products_categories.parentId` e `variantsCategories`; `products.categories`, `products.variantsCategories`, `products.selectableBundleProducts[].categoryId`, `products.selectableVariantsBundleProducts[].categoryId`; `groups.promotions[]` (`conditions.categories.ids`, `actions.categoriesIds`); nei punti vendita (letti dalle copie in `common.places`) `printStations[].summaryCategoriesIds`, `kiosk.upsellingCategoryId`, `kiosk.productsCategories[]._id`, `selfOrdering.priceListsConfig.<listino>.productsCategories[]._id`, `integrations.tsh.categoriesMap.<idCategoria>`. Degli id dei punti vendita (postazioni di stampa, centri di produzione) si leggono solo `printStations[].id` e `productionCenter[].id`.

## products — prodotti del gruppo (database del gruppo)
Collection `legacy-write` (`PRODUCTS_OWNED_FIELDS`, `PRODUCTS_OWNED_TREES`, `PRODUCTS_STOCK_LEAVES` e `PRODUCTS_INSERT_ONLY_FIELDS`, passo C3): il backend inserisce documenti interi nella forma che scrive il backoffice legacy (`POST /v1/groups/{groupId}/products`, 58 chiavi, array sempre presenti), modifica solo i campi posseduti con `$set`/`$unset` (per **percorso foglia** dentro `availability`, `variant`, `modularBundle`, `colors.pos`, `shippingInfo`, `roomsSettings`, `integrations`, `medias.images`; le mappe `printStations` e `printStationsNoRooms` come alberi, una voce per punto vendita; `quantity` solo alle foglie `quantity.__<placeId>.__<storageId>.min|max|location`), imposta `trash`/`trashDate` ed elimina (definitivamente, solo dal cestino). **Mai scritti dal catalogo**: `quantity.*.value` (dal passo VS1 lo muove solo il servizio `stock` con `$inc`, sezione `warehouse`), `quantity` come oggetto intero (nel registro è solo-inserimento e lettura, come `lastAveragePrice`: l'ultima barriera rifiuta `quantity`, `quantity.__p`, `quantity.__p.__s` e `quantity.__p.__s.value`; si scrivono solo le foglie `min|max|location`) e `lastAveragePrice` (li muove il magazzino; `lastAveragePrice` si scrive solo azzerato in un documento nuovo), `tags`, `related`, `parentId` (sempre vuoti, solo in un documento nuovo), e ogni chiave che il registro non elenca (quelle del POS e delle integrazioni restano). I prezzi (`prices`) sono scritti dalle route del prodotto e, nella sola copia dell'aliquota, dal riallineamento di un'aliquota del gruppo (`prices[].tax` e `prices[].taxData`, con `price` ricalcolato). Nessun indice (a oggi in 29 database su 150 ci sono `barcode.value_1` e `code_1`, creati altrove; le ricerche per `code`, barcode e PLU sono scansioni limitate con `maxTimeMS`). Dati reali del 2026-11-23: 94.437 prodotti, fino a 5.172 per gruppo e 28 KB per documento, 16.159 nel cestino.

**Sincronizzazione dei tabacchi (passo C7).** Scrive questa collection con `bulkWrite` in una transazione, **senza nessuna chiave nuova**: inserisce prodotti interi di `type: 'tobaccos'` e, sui prodotti `tobaccos`/`games`/`monopoly` abbinati per `code`, imposta soltanto `noDiscount`, `availability.warehouse`, `name.it`, `shortName.it`, `description.it`, `shortDescription.it`, `categories`, `prices`, `barcode` (se il listino ne ha), `placesAvailability` e `updateDate`, più `measureLoad`, `measureDownload` e `measureConversionRatio` (solo se diversi) e `status` (disattivazione dei tabacchi usciti dal listino, riattivazione di quelli tornati). Tutti campi già posseduti. Scrive anche `measureUnits` e `updateDate` del documento del gruppo (collection `groups` del database comune, unità `kg` e `pz` che mancano, con la scrittura del catalogo delle unità di misura).

Mapping campo API ↔ campo del documento (le chiavi senza funzione del gruppo non compaiono nell'API; "tollerante" = lettura che rende `null`, `false` o lista vuota per `NaN`, tipo sbagliato o chiave assente):

| Campo API | Campo del documento | Tipo BSON e dati reali |
|---|---|---|
| `id` | `_id` | ObjectId |
| `type`, `family`, `isModifier` | `type`; calcolata; `variant.status` | `type`: `product` 81.455, `tobaccos` 12.738, `games` 122, `service` 38, `exempt` 14, `null` 70 (letto `null`); `variant.status` vero in 14.020, assente in 285; `isModifier` non cambia dopo la creazione |
| `enabled` | `status` | booleano |
| `code` | `code` | testo; `null` in 2.393 (letto `null`); `""` in un documento nuovo |
| `plu` | `plu` | testo (40.578), `null` (52.506), assente (1.353); scritto come testo di cifre senza zeri iniziali o `null` (il POS lo confronta come stringa) |
| `barcodes[]` `{ value, loadQuantity, saleQuantity }` | `barcode[] { value, qtLoad, qtSale }` | array; `qtLoad` solo con `warehouse`; elementi che non sono oggetti con `value` testo **non vuoto** si ignorano (il backoffice legacy crea i prodotti con una riga vuota `{ value: "" }`) |
| `name`, `shortName`, `description`, `shortDescription` | stessi nomi | oggetti per lingua; `shortName` fino a 18 caratteri |
| `favorite`, `favoriteHandheld`, `generic`, `toCheck`, `noDiscount`, `featured` | stessi nomi | booleani; assenti = `false` |
| `brandId` | `brandId` | ObjectId o `null` |
| `categoryIds[]` | `categories[]` | ObjectId (o testo esadecimale, letto): 3.706 riferimenti orfani, mostrati per id |
| `attributeIds[]` | `attributes[]` | testi (id di `products_attributes.attributes[]`) |
| `position`, `productionValue` | stessi nomi | Int32 o `null` |
| `duration`, `maxConcurrent` | `time`, `max` | `HH:mm` o `""`/`null`; `max` Int32 o `null` (`NaN` in 2.307, letto `null`) |
| `validFrom`, `validTo` | `startDate`, `endDate` | `Date` o `null` (in lettura anche testo ISO) |
| `availability.pos\|warehouse\|scales\|ecommerce` | `availability.pos\|warehouse\|scales\|ecommerce` | booleani |
| `integrations.floodOrders\|yellgo\|leggimenu` | `integrations.floodOrders\|yellgo\|leggimenu` | booleani |
| `scaleType` | `scaleType` | Int32 `0` (`weight`) o `1` (`piece`); `NaN` in 8.416 (letto `null`) |
| `loadUnit`, `unloadUnit`, `conversionRatio` | `measureLoad`, `measureDownload`, `measureConversionRatio` | testi (il `value` di `groups.measureUnits[]`, non l'id), numero (`NaN` possibile) |
| `colors.text`, `colors.background` | `colors.pos.text`, `colors.pos.background` | `#RRGGBB` |
| `dining.halfPortion`, `.hiddenOnHandheld`, `.affiliatedMenu`, `.reversePrint`, `.feePercentage` | `roomsSettings.halfPortion`, `.handheldHidden`, `.affiliatedMenu`, `.reversePrint`, `.percentageFee` | booleani, numero o `null` |
| `modifier.type`, `.pricePercentagePlus`, `.pricePercentageMinus`, `.description` | `variant.type`, `.pricePercentagePlus`, `.pricePercentageMinus`, `.description` | `pm`/`p`/`m`/`i` ↔ `addRemove`/`add`/`remove`/`info`; `variant.type` `null`, assente (13.156) e altri testi (438) si leggono `null`; numeri o `null` |
| `requiredModifierIds`, `modifierIds`, `excludedModifierIds`, `modifierCategoryIds` | `variantsRequired`, `variants`, `variantsExcluded`, `variantsCategories` | array di ObjectId; assenti in molti documenti |
| `components[] { productId, quantity, waste }` | `bundleProducts[] { _id, quantity, waste }` | `quantity` nell'unità di carico del componente |
| `menu[] { categoryId, quantity, course, productIds }` | `selectableBundleProducts[] { categoryId, quantity, exit, products[{ _id }] }` | `exit` `NaN` in 13 (letto `null`); si scrive solo con `rooms` |
| `modifierChoices[] { categoryId, freeQuantity, priceRule, productIds }` | `selectableVariantsBundleProducts[] { categoryId, freeQt, priceType, products[{ _id }] }` | `h`/`l` ↔ `highest`/`lowest` |
| `modularPriceRule` | `modularBundle.priceRule` | `average` ↔ **`avarage`** (refuso conservato), `sum`, `fixed`, `null` |
| `prices[]` | `prices[] { id, listId, currency, tax, taxData{ id, value, department, description, natura }, price, taxed, discount, startDate, endDate, startTimeDaily, endTimeDaily, weekDays, fromQt, maxQtSell }` | vedi sotto |
| `places[] { placeId, favorite, favoriteHandheld, position, productionCenterId }` | `placesAvailability[] { id, favorite, favoriteHandheld, position, productionCenterId }` | **due forme**: oggetti (69.305 elementi) e ObjectId semplici (78, formato storico, riscritti nella forma attuale solo quando si scrive `places`); vuota o assente in 30.996 documenti = per tutti; 78 riferimenti a punti vendita inesistenti |
| `printStations`, `counterPrintStations` | `printStations`, `printStationsNoRooms` | mappe `{ "__<placeId>": [idPostazione] }` |
| `stock { <placeId> { <storageId> { quantity, min, max, location } } }` | `quantity { "__<placeId>" { "__<storageId>" { value, min, max, location } } }` | `value` sola lettura per il catalogo (`$inc` del servizio `stock`, passo VS1); si scrivono `min`, `max`, `location` |
| `costs` | `lastAveragePrice { lastSupplierId, total{ lastPrice, averagePrice, weightedAveragePrice, … }, suppliers{ <id> { … } } }` | solo lettura; zero in un documento nuovo |
| `simpleCost` | `simpleCost` | numero o `null` |
| `suppliers[] { contactId, code, name, minQuantity, deliveryTime, deliveryTimeUnit, favorite, priceLists[] }` | `suppliers[] { id, code, name, minQt, deliveryTime, deliveryTimeUnit, favorite, companyLists[{ id, price, discount1, discount2, discount3 }] }` | `id` ObjectId (o testo, scritto dal magazzino), `delivetyTime` (refuso del magazzino) letto come `deliveryTime`; le chiavi sconosciute di un elemento restano |
| `shipping.width\|height\|depth\|weight` | `shippingInfo.width\|height\|depth\|weight` | numeri o `null` |
| `image`, `gallery[]`, `internalFileName`, `externalUrl` | `medias.images.main`, `.gallery[]`, `.internalFileName`, `.externalUrl` | descrittori come i loghi delle aziende; contenitori di ripiego `medias.images` e `medias` |
| `trashed`, `trashedAt` | `trash`, `trashDate` | `trash` booleano (16.159 veri); `trashDate` solo nei documenti cestinati da questo backend |
| `createdAt`, `updatedAt` | `insertDate`, `updateDate` | Date; `updateDate` è la versione per il POS |

**Prezzi.** `price` è il netto (8 decimali), `taxed` il prezzo con IVA (2 decimali dal form, fino a 8 dall'import), in **unità di valuta decimali**; `tax` la percentuale; `taxData` la copia dell'aliquota del gruppo (`id`, `value`, `department`, `description`, `natura`). `listId` e `taxData.id` sono sempre testi; `startDate`/`endDate` sono **`Date` (735) o testo ISO (784)** o `null`, e le route scrivono il testo ISO come il backoffice legacy. 6 prezzi hanno `price`/`taxed` `NaN` (letti `null`); più prezzi per lo stesso listino in 2.008 prodotti; 44 listini e 2 aliquote inesistenti; `taxData` diversa dall'aliquota attuale in 528 prezzi (la riallinea una modifica dell'aliquota). L'indice dell'array è stabile (il POS modifica `prices.<n>`).

**Guardie di concorrenza.** `updateDate` (e `placesAvailability`) devono essere ancora quelli letti, e ogni campo che la scrittura imposta deve avere ancora il valore letto (`sameAs`): il POS scrive i prezzi per indice senza toccare `updateDate`. I contenitori di ogni foglia scritta devono essere mancanti o oggetti. La versione (`ETag`) copre i campi scritti dal backend tranne `quantity` (di cui entrano solo `min`, `max` e `location`), `lastAveragePrice`, `tags`, `related` e `parentId`.

Riferimenti al prodotto (controllati prima di eliminarlo, vedi `doc/API.md`): `products.bundleProducts[]._id`, `products.selectableBundleProducts[].products[]._id`, `products.selectableVariantsBundleProducts[].products[]._id`, `products.variantsRequired`, `products.variants`, `products.variantsExcluded`, `products_categories.variants`, `users.servicesId`, `groups.productsFavorites[].favorites[]._id`, `groups.promotions[].conditions.products.ids` e `actions.productsIds`. Un prodotto fa riferimento a: `brandId` (`products_brands`), `categories`, `variantsCategories`, `selectableBundleProducts[].categoryId` e `selectableVariantsBundleProducts[].categoryId` (`products_categories`), `attributes` (`products_attributes.attributes[].id`), `suppliers[].id` (`contacts` con `supplier: true`), `placesAvailability[].id`, `printStations`, `quantity` (copie dei punti vendita in `common.places`: `printStations[].id`, `productionCenter[].id`, `storages[].id`), `prices[].listId` (`groups.priceLists`), `prices[].currency` (`groups.currencies`), `prices[].taxData.id` (`groups.taxes`), `measureLoad`/`measureDownload` (`groups.measureUnits[].value`), `medias.images.main|gallery` (`files`).

## tobaccos — listino nazionale dei tabacchi (database common, collection legacy condivisa)
Il listino ufficiale ADM, **unico per la piattaforma**, che il legacy sostituisce per intero a ogni importazione (`ms-tgm-service`) e che legge la sincronizzazione del catalogo. Collection `legacy-write` (`TOBACCOS_OWNED_FIELDS`): il nuovo backend **inserisce documenti interi** e **cancella tutto**, sempre insieme, in una transazione (passo T3); non modifica mai un documento. Nessuna chiave aggiuntiva, nessun validatore (i documenti del legacy possono avere tipi diversi).

| Campo | Tipo BSON | Note |
|---|---|---|
| `_id` | ObjectId | |
| `category` | stringa | colonna 1 del file; `''` se vuota |
| `code` | stringa | colonna 2; obbligatorio e unico nel file (l'unicità non è un indice: il legacy non la garantiva) |
| `name`, `shortName` | stringhe | colonne 3 e 4 |
| `priceKg`, `price`, `unitWeight` | numero (Int32 se intero, Double altrimenti) o `null` | colonne 5, 6, 7; mai negativi né `NaN` (il legacy poteva scrivere `NaN`: la lettura lo mostra come `null`) |
| `numPieces` | numero intero o `null` | colonna 8 |
| `minLotKg` | numero (non negativo) o `null` | lotto minimo in kg: colonna 9 del file con le colonne dei lotti, `null` nel formato precedente o con la cella vuota |
| `packsPerLot` | numero intero o `null` | confezioni per lotto: colonna 10 del file con i lotti, altrimenti `null` |
| `description` | stringa | colonna 9 (colonna 11 nel file con i lotti) |
| `barcodes` | array di `{ barcode: stringa, quantity: intero \| null }` | colonne 10–29 (12–31 nel file con i lotti), fino a dieci coppie; `barcode` è `^[0-9]{8,14}$` |
| `measureLoad`, `measureDownload` | stringhe | sempre `kg` e `pz` (unità di carico e di scarico del prodotto che la sincronizzazione crea) |
| `measureConversionRatio` | numero (> 0) | pezzi in un chilo: `packsPerLot / minLotKg` se il lotto è valido, altrimenti `1 / unitWeight`, altrimenti `priceKg / price`, altrimenti `1`; 6 decimali. I listini importati prima dell'aggiunta non lo hanno: la sincronizzazione lo calcola dagli altri campi |
| `insertDate` | data | momento dell'importazione, uguale per tutto il file |

Indici creati all'avvio (non univoci, la collection è del legacy): `name_1`, `code_1`. Le letture sono pagine con limite 100 e proiezione.

Dal passo C7 il listino è anche **la sorgente della sincronizzazione dei tabacchi** (`doc/API.md`, "Catalogo: sincronizzazione dei tabacchi"): una lettura sola, in ordine di `_id`, dei campi `code`, `name`, `category`, `price`, `description`, `barcodes`, `priceKg`, `unitWeight`, `minLotKg`, `packsPerLot` e `measureConversionRatio`, con ogni valore trattato come dato esterno (tipo e lunghezza controllati); la data dell'ultima importazione è il tempo di creazione dell'`_id` più recente.

## countries — paesi e province (database common, collection legacy condivisa)
Passo 9-ter. Letta da tutti (select del backoffice, POS), scritta dal solo PSA. Il POS scarica l'intero elenco e cerca per `code`: la forma è quella del legacy.

| Campo | Tipo | Note |
|---|---|---|
| `_id` | ObjectId | |
| `code` | string | 2 lettere maiuscole, **mai modificabile**; univoco (vedi sotto) |
| `name` | string | 1–100 caratteri (nei dati esistenti fino a 32) |
| `areas` | array di `{ code, name }` | province; `code` 2 lettere maiuscole, mai modificabile, univoco nel paese; solo l'Italia ne ha (110 in development); un `areas` che non è un elenco (`null`, `'none'`) si legge come vuoto e al primo inserimento diventa un elenco |
| `insertDate` | Date | alla creazione dal nuovo backend; i documenti di development non l'hanno |
| `updateDate` | Date \| null | `null` alla creazione, poi la data dell'ultima scrittura |

Campi posseduti (`COUNTRIES_OWNED_FIELDS`): `code`, `name`, `areas`, `insertDate`, `updateDate`; ogni altra chiave di un paese o di una provincia è del legacy e non si tocca mai. Scritture: inserimento di un documento intero (`areas: []`), `$set` di `name` e `updateDate`, `$push` / `$pull` / `$set` posizionale (`arrayFilters`) su `areas`, `deleteOne`. L'inserimento di una provincia è **un solo update atomico** condizionato dall'assenza di quel `code` tra le province: l'elenco non si legge e riscrive mai. **Indici:** nessuno. L'unicità del `code` di paese è garantita dalle scritture (controllo prima e dopo l'inserimento); l'indice univoco aspetta il conteggio dei duplicati in produzione, non ancora fatto (in development nessun duplicato su 240 paesi). Un paese o una provincia **in uso** (`countryCode`, e `countryAreaCode`, di una azienda o di un punto vendita nelle copie del common, cestinati compresi) non si elimina; i contatti dei gruppi non si controllano.

## documents — fatture del gruppo e coda di invio del legacy

### documents del database del gruppo (collection legacy condivisa, passo VS5)
`legacy-write` (`DOCUMENTS_OWNED_FIELDS`). Il nuovo backend **inserisce** il documento di una fattura creata da una vendita `invoice` (modulo `sales`, `sales.invoice.repository.ts`, nella transazione della vendita) nella forma del `doc3` del legacy e poi cambia **solo** `sendStatus` (`notQueued` → `queued`, con filtro sullo stato letto: il worker dell'invio può averlo già spostato). Campi (tipi BSON del driver: interi in Int32, gli altri numeri Double, come il legacy): `_id`, `userId` (operatore, `ObjectId` o `null`), `date` (data della vendita), `number`, `prefixSuffix` (`''` senza sezionale), `type: 'invoice'`, `companyId`, `placeId`, `storageId` (deposito di cassa, o `null`), `company` e `counterpart` (**copie costruite dal database per allowlist**: dell'azienda `_id`, `name`, `code`, `code2`, indirizzo, `countryAreaCode`, `countryCode`, `currencyCode`, `email`, `telephone`, `invoicesPS`, `invoicesPSValues`, `banks` (`id`, `name`, `iban`, `abi`, `cab`, `bic`, `default`), `settings.global.discountLines` e di `fattura_elettronica` solo `hub`, `IdTrasmittente_paese|codice`, `rea_*`, `regime_fiscale`; del contatto l'anagrafica di persona e di azienda, `contactCode`, recapiti e di `fattura_elettronica` `formato_trasmissione`, `identificativo`, `codice_destinatario`, `pec`, `regime_fiscale`, `split_payment`, `riferimento_amministrazione`; **mai** account, `password`, `tokens`, servizi, note, carte, listini, integrazioni, impostazioni di e-commerce o logo), `customerType`, `note`, `adjustmentType`, `discountPercentage`, `discountValue`, `totalTaxableWithoutDiscount`, `totalTaxable`, `totalTax`, `totalWithoutDiscount`, `total` (numeri, mai testi), `totalLastPrices: 0`, `records` (le righe della vendita, già ridotte all'allowlist), `saleId`, `saleTimestampId`, `fattura_elettronica { tipo, progressivo_invio }` (`progressivo_invio` `null` se il documento non va in coda: senza hub o con un hub non ammesso; non si consuma), `XML` (allowlist con controllo di dominio dei valori, o `null`), `metadata { unpaidIds }` (solo la riepilogativa: gli id delle vendite raccolte, come testi), `sendStatus` (`null` senza hub, `notQueued` con un hub finché non è in coda o se l'hub non è ammesso), `groupId` (solo se va in coda), `insertDate`, `updateDate`. Senza cliente o con la data fuori finestra **non si crea nessun documento**. Indici: nessuno dichiarato; la numerazione (VS3) ne crea due di supporto a runtime.
**Campi che il legacy legge senza protezione** (allineati dal backend a ogni scrittura): `counterpart` è `{}` (mai `null`) per un documento senza contatto, e le letture del backend trattano `{}` e `null` come "nessun contatto"; `XML.FatturaElettronicaBody.DatiPagamento` c'è sempre, con `CondizioniPagamento` (`null` se non ce ne sono) e `DettaglioPagamento` (`[]` se non ci sono pagamenti), anche per le fatture e le note di credito, e le letture trattano lo scheletro e un `XML` nullo come "nessun pagamento"; `totalLastPrices` (numero, `0`) c'è su ogni documento; `fattura_elettronica` c'è anche sui documenti non fiscali, nella forma `{ tipo: '', progressivo_invio }` che il legacy scrive, con `progressivo_invio` = quello dell'ultimo documento (numero più alto) dello stesso tipo, sezionale e anno fiscale più uno (`1` se non ce n'è, un precedente `null` o assente vale `0`), letto nella stessa transazione e dopo la riserva del numero (il contatore della serie è il blocco); la sostituzione conserva il blocco memorizzato e completa solo `totalLastPrices` se manca. Non è il progressivo di invio delle fatture elettroniche, che resta uno per azienda e anno sui soli `invoice` e `credit-note`.

**Scrittura dei documenti non fiscali (passo DOC3b).** `delivery`, `estimate`, `proforma`, `customer-order` e `order` si scrivono dal backoffice nella forma del legacy: `userId`, `companyId`, `placeId`, `type`, `number`, `prefixSuffix`, `date`, `insertDate`, `updateDate`, `company` e `counterpart` (copie), `customerType` (1 persona, 2 azienda), `note`, i totali (`totalTaxableWithoutDiscount`, `totalTaxable`, `totalTax`, `totalWithoutDiscount`, `total`, `adjustmentType`, `discountPercentage`, `discountValue`), `records`, `XML`, `status` (ordine cliente: numerico 1-12, dal passo DOC3b parte da 1; altri tipi `null`; DDT `'invoiced'` quando è fatturato, azzerato a `null` da `invoicing-reset`), `useLoadMeasureUnit` (ordine fornitore) e `storageId` (DDT e ordine fornitore, il magazzino di movimento; `null` senza magazzino). Campi aggiunti, **solo** in `floodCloud`: `v`, `createdBy` (`{ kind: 'user', userId }`, o `{ kind: 'legacy' }` per un documento che il legacy ha creato), `revision` (cresce a ogni scrittura: con `updateDate` è la guardia delle scritture condizionate), `operations[]` (`{ kind: 'create'|'update'|'invoicingReset', at, by }`, le ultime), `anomalies[]` (`{ at, operation, source: 'stock'|'numbering', code, productId?, type? }`, le ultime) e `warehouseRuleId` (la regola di magazzino scelta, `null` se è quella delle casse). `DOCUMENTS_OWNED_FIELDS` comprende ora anche `status`, `useLoadMeasureUnit` e `floodCloud`. **Movimenti di magazzino** (`warehouse`): un DDT scrive l'origine `{ kind: 'document', id, seq }`, `documentId` (l'id del documento) e `documentType`, `documentDate` e `documentNumber` (numero con sezionale), `saleId: null`; l'eliminazione del documento aggiunge i movimenti di segno opposto (la restituzione per intero). Lo scarico scritto dal **legacy** per un DDT che ha salvato (movimenti con `documentId` e senza `origin`) si legge a ogni modifica ed eliminazione del DDT e conta come già fatto (si scrive solo la differenza; l'eliminazione lo restituisce), con l'anomalia `legacyStateApproximated`.

**Invio di nuovo, modifica e gestione manuale (passo DOC4c).** Nessun campo nuovo: `floodCloud.operations[].kind` dei documenti ammette anche `resend` e `manual` (e `update` per la modifica di una fattura), quello delle vendite anche `revise` (una modifica della vendita di una fattura: righe, totali, pagamenti, data e nota si sostituiscono, `floodCloud.serverCheck`, `totalsBy`, `splitPayment`, `warehouse` e `invoice.number` si aggiornano), e il documento può passare da `rejected`, `validationError`, `processingError` o assente a `notQueued` e `queued` (`groupId`, `company`, `counterpart` e `fattura_elettronica.progressivo_invio` si riscrivono), oppure a `sendStatus: 'manually'`. Nella coda di invio questo backend ora **toglie** anche un record (`QueueInbox.withdraw`, solo se il worker non lo tiene e il file non può essere dal provider: regola in `src/db/queue-record-rules.ts`), oltre a inserirlo.

**Fattura da preventivo, DDT o scontrini (passo DOC4b).** `DOCUMENTS_OWNED_FIELDS` comprende ora anche `toDocumentId`: un preventivo o una proforma convertiti hanno `status: 'invoiced'` e `toDocumentId` = l'`ObjectId` della fattura (`invoicing-reset` lo riporta a `null`); un DDT fatturato ha solo `status: 'invoiced'`. La fattura tiene le sorgenti in `metadata`, come testi esadecimali: `metadata.fromDocumentId` (il preventivo o la proforma; **non** nel campo `fromDocumentId` del documento, che la coda di invio legge come fattura originale di una nota di credito), `metadata.deliveryIds` (i DDT, in ordine di richiesta) e `metadata.unpaidIds` (le vendite: il nome del legacy). Le vendite raccolte passano a `status: 'invoiced'` come per la fattura riepilogativa (VS5), con `unpaid` e i pagamenti invariati. La vendita della fattura nata da DDT o da scontrini porta `floodCloud.noWarehouse: true` (nessun movimento di magazzino alla creazione né a reso e annullo: `stockTargetOf` non la considera) e le righe copiate di una vendita portano `XML.AltriDatiGestionali` (`SCONTRINO`) in `records[].XML`. Nessuna collection né indice nuovi. La fattura nata da DDT porta in `XML.FatturaElettronicaBody.DatiGenerali.DatiDDT` una voce per DDT (`NumeroDDT` come stampato, `DataDDT` `YYYY-MM-DD`, `RiferimentoNumeroLinea` numeri delle righe della fattura), scritta dal server e letta dal pacchetto `fatturapa/` (§13 della guida tecnica).

**Note di credito (passo DOC5).** Il documento `type: 'credit-note'` è scritto dal cloud con la forma del legacy: `fattura_elettronica { tipo: 'TD04', progressivo_invio }`, `fromDocumentId` (la fattura che corregge: **campo posseduto dal cloud** in `DOCUMENTS_OWNED_FIELDS`, letto dal worker per citarla in `DatiFattureCollegate`), `saleId` e `saleTimestampId` copiati dalla fattura (la nota **non è una vendita**: nessun documento in `sales`), `userId` (l'utente, o l'operatore dichiarato dalla cassa), `number` e `prefixSuffix` nella serie `credit-note` di `document_counters`, `sendStatus` (`null` senza hub, `notQueued`/`queued` e `groupId` con hub), pagamenti vuoti per la nota di una fattura, `totalLastPrices: 0`. `floodCloud.credit` `{ lines: [ { index, quantity } ], loadStock }` (nuovo, solo delle note fatte dal cloud) tiene le righe della fattura che la nota ha ripreso (`index` è la posizione in `records` della fattura) e se la merce è tornata in magazzino: serve alla modifica e a sommare quanto una fattura ha già ripreso (una nota del legacy senza `floodCloud.credit` conta come totale). La fattura riceve `toDocumentId` = l'`ObjectId` dell'ultima nota; tutte le note si trovano per `fromDocumentId` (indice `{ type, date, _id }` esistente). Il carico di magazzino ha `origin { kind: 'document', id }` (stessa origine del DDT, con carico invece di scarico). Nessuna collection né indice nuovi. Una nota **totale** ha `records` e totali (`total*`, `adjustmentType`, `discountPercentage`, `discountValue`) **copiati verbatim** dalla fattura; una parziale li ha calcolati dal motore. `floodCloud.credit.lines[].quantity` ha il segno della riga fatturata (una riga con quantità negativa si riprende con una quantità negativa). `floodCloud.idempotencyId` (testo: SHA-256 esadecimale di gruppo, chi chiede e chiave della richiesta) e `floodCloud.idempotencyFingerprint` (SHA-256 del corpo): indice **univoco parziale** `floodCloud.idempotencyId_1` su `documents` (solo dove `floodCloud.idempotencyId` è una stringa, creato dal cloud prima della prima nota del gruppo, `DOCUMENTS_IDEMPOTENCY_INDEX`). L'`_id` della nota è un `ObjectId` nuovo (la coda di invio si legge in ordine di `_id`).

**Azioni dell'ordine a fornitore (passo DOC8a).** `DOCUMENTS_OWNED_FIELDS` comprende ora anche `downloaded` e `movementCreated`, i due segni che il legacy imposta sull'ordine (`type: 'order'`): `downloaded: true` al primo export "AAMS;Quantità" per Logista, `movementCreated: true` al carico a magazzino. Il cloud li porta **solo a `true`** e mai a `false` (il legacy li riportava a `false` eliminando il movimento: il cloud non elimina movimenti di un ordine). `floodCloud.operations[].kind` ammette anche `logistaExport` e `stockLoad`; `floodCloud.warehouseRuleId` è la regola con cui si è caricato. Il carico scrive nel database del gruppo un movimento `L` della collection `warehouse` (come ogni movimento del magazzino cloud: `documentId` = l'ordine, `origin { kind: 'document', id, seq }`, `documentType: 'order'`, data e numero stampato dell'ordine come riferimento); scrive `supplierId` (il fornitore dell'ordine, se è ancora un contatto del gruppo) ma non `warehouseMovementId`, e non cambia la collection. Nessun indice nuovo.

**Fatture passive (passo DOC6).** Il tipo `passive-invoice` di `documents` è scritto dal cloud dal file di una fattura d'acquisto: `number` è il testo del fornitore (non una numerazione nostra), `prefixSuffix: ''`, `date` mezzanotte UTC, `company` e `counterpart` (il fornitore) copiati, totali e `records` nella forma del legacy, `XML` ricostruito, `fattura_elettronica { tipo }`, `storageId`, `status: null`; non entra mai nella coda di invio. `floodCloud.passive` (nuovo) `{ key, supplierKey, number, year, kind, signature, documentType, fileId, sha256, size, stockLoaded, matches, supplierCreated, issues }` con indice **univoco parziale** `floodCloud.passive.key_1` (azienda, fornitore, numero, anno). Collection **nuova** `passive_invoice_files` del database del gruppo (`ownership: 'new'`): `{ _id, documentId, companyId, placeId, kind: 'xml'|'p7m', sha256, size, content (Binary, al più 5 MB), uploadedBy, uploadedAt }`, indice univoco `documentId_1`; scritta e cancellata solo dal modulo delle fatture passive insieme al documento.

**Ordinamenti dell'elenco (2026-12-11): nessun indice nuovo.** `sort=date`/`-date` usa `type_1_date_-1__id_-1` (letto al contrario per l'ascendente); `number` e `total` si calcolano nel database (chiave di ordinamento calcolata, cursore con il `sort`) sull'insieme che i filtri già limitano (tipo e periodo di al più un anno, o il cliente) e hanno `maxTimeMS` (`503` oltre): un indice su `number` o `total` non servirebbe, perché la chiave è calcolata (un valore del tipo sbagliato vale «senza valore») e il filtro del periodo resterebbe una scansione dei documenti. Lo stesso per `sales` (`date_-1__id_-1`; `number` = `fiscalReceiptInfo.number`, `total` = `finalTotalCheckout`), `warehouse` (`date` sugli indici di lista; `documentDate`, `documentNumber`, `lineCount` calcolati) e `pos_clousures`/`pos_shift`/`pos_workshift` (indice sulla data; gli altri calcolati sul periodo).

**Lettura dei documenti (passo DOC1).** Il modulo `documents` legge tutti i tipi (`invoice`, `credit-note`, `delivery`, `estimate`, `customer-order`, `order`) in sola lettura, con perimetro per `companyId` (CA) e `placeId` (PA), e la coda di invio (database esterno, sola lettura, `maxTimeMS`). **Indici aggiunti dal nuovo backend** (non univoci, creati dal guard a runtime e alla creazione del gruppo): `{ type: 1, date: -1, _id: -1 }` (nome `type_1_date_-1__id_-1`, tabella ordinata per data) e `{ counterpart._id: 1, date: -1 }` (nome `counterpart._id_1_date_-1`, documenti di un cliente); si sommano a quelli del legacy e della numerazione. Nessun indice sulla coda.


**Legame con la vendita.** La vendita porta `floodCloud.invoice { documentId, number, prefixSuffix, year, queuedAt? }`; `queuedAt` è il segno del tentativo di mettere il record in coda (scritto prima del record, tolto se la coda rifiuta: una ripetizione della vendita rimette in coda solo un documento senza segno). Per le vendite del legacy il documento si trova per `{ companyId, date, saleId }` (la data del documento è quella della vendita: usa l'indice `companyId_1_date_-1`).

### Coda di invio (database esterno `<prefisso><env>_queue`)
Passo 9-ter/3. Non è un database di Flood Cloud: è la **coda delle fatture e note di credito elettroniche** del legacy (`ms-documents-service`, `ms-sales-service` e `CronEngine`, che è l'unico a inviare; in futuro il microservizio di invio). Sta sul cluster del database common (`APP_ENV` e `DB_NAME_PREFIX` come gli altri, nome costruito solo da `src/db/names.ts`), collection `documents`, registrata `legacy-write` (`QUEUE_DOCUMENTS_OWNED_FIELDS`) dal passo VS5. Il backend la **legge** solo dal repository dei documenti in errore, attraverso `Databases.queue()` (connessione di analisi, sola lettura: nessun metodo di scrittura, nessuna aggregazione `$out`/`$merge`); l'**unica scrittura** (passo VS5) è `Databases.queueInbox().enqueue(record)`, un accesso minimo, usato solo dal servizio di scrittura delle vendite, che con un `updateOne` `upsert` e `$setOnInsert` sull'`_id` del documento inserisce il record **una volta sola** (una ripetizione non lo duplica né sovrascrive i campi del consumatore) e rifiuta ogni campo fuori da `QUEUE_DOCUMENTS_OWNED_FIELDS`; **non crea nessun indice e non cambia né cancella mai un record** (oggi esiste solo `_id`; in produzione non è stata profilata, per questo ogni query ha `maxTimeMS`, un limite e il cursore su `_id`). Un database o una collection assenti si leggono come vuoti.

Un documento in coda è una **copia intera** del documento fiscale del gruppo più `groupId` e `dealerId`; quello scritto dal nuovo backend (VS5) è `{ _id (lo stesso del documento), dealerId, …documento, sendStatus: null, sale: { _id, fullMeal } }`, scritto **dopo** il commit della vendita e solo se l'azienda ha un hub (`aruba` o `aruba__<dealer>`) e la fattura un cliente; il tentativo è segnato in `floodCloud.invoice.queuedAt` della vendita, così un record non si scrive due volte. Campi che il backend legge (proiezione fissa, ogni valore trattato come dato legacy non fidato: il tipo sbagliato diventa `null`):

| Campo | Tipo atteso | Uso |
|---|---|---|
| `_id` | ObjectId | ordine e cursore (un `_id` di altro tipo non si elenca) |
| `groupId` | ObjectId | perimetro (mai `dealerId`) e nome del gruppo |
| `type` | `invoice` \| `credit-note` | tipo documento e filtro |
| `number`, `prefixSuffix`, `company.invoicesPS` | numero o stringa; `prefix` \| `suffix` | numero mostrato |
| `date`, `total` | Date, numero | data e importo |
| `customerType`, `counterpart.name`, `counterpart.surname`, `counterpart.companyName` | 1 \| 2, stringhe | nome del cliente (mai gli altri dati della controparte) |
| `fattura_elettronica.tipo`, `company.name` | stringhe | tipo FE e azienda |
| `sendStatus`, `error` (`errorCode`, `errorDescription`) | stringa; oggetto | condizione di elenco, stato e dettaglio dell'errore |

Non si leggono mai `XML`, `hubId`, `sent`, `dealerId` né gli altri dati della controparte. Condizione di elenco (quella del legacy): `error` presente e non nullo, oppure `sendStatus` in `processingError`, `rejected`, `notDelivered`, `deliveryImpossible`, `refused`, `effectiveDate`.

## contacts — contatti del gruppo (database del gruppo, collection legacy condivisa, passo K1)

Clienti, fornitori e contatti generici (né l'uno né l'altro): una sola collection per gruppo, condivisa da tutti i punti vendita. Collection `legacy-write` (`CONTACTS_OWNED_FIELDS`): le crea, modifica, cestina ed elimina `/v1/groups/{groupId}/contacts`; il POS e il vecchio backoffice la scrivono ancora. **Nessun indice nuovo** (il legacy ha indici univoci parziali su `account.email` e `account.telephone`, che questo backend non crea e di cui mappa il rifiuto in `409 taken`). Nomi API in inglese (`doc/API.md`); il documento resta nella forma legacy. Una scrittura imposta `$set`/`$unset` dei soli campi posseduti, mai l'array `fidelities`.

| API | Documento | Note |
|---|---|---|
| `id` | `_id` | |
| `code` | `contactCode` | testo, `''` se vuoto |
| `customer`, `supplier` | `customer`, `supplier` | booleani; entrambi falsi: "Generico" |
| `contactGroupId` | `cGroupId` | `ObjectId` o `null`; in lettura anche testo esadecimale (`''` ⇒ `null`) |
| `priceListId` | `listId` | id di un listino di `groups.priceLists` o `null` |
| `notes` | `note` | testo o `null` |
| `profilingOptOut` (passo ST13b) | `profilingOptOut` | booleano, **chiave nuova** che il legacy non conosce e non legge (`CONTACTS_OWNED_FIELDS`): `true` = il contatto è opposto alla profilazione e il CRM lo esclude (elenchi, scheda, conteggi per persona, compleanni); assente o non `true` ⇒ `false`. Scritta con `$set` come ogni campo posseduto; mai nelle API pubbliche; la chiave di negozio può solo portarla a `true` |
| `person.firstName`, `person.lastName` | `name`, `surname` | `''` se vuoti; testo cifrato del legacy (`<hex>$<hex>`) mostrato come `''`, mai decifrato |
| `person.taxCode` | `code` | codice fiscale, maiuscolo |
| `person.birthDate` | `birthDate` | `Date` a mezzanotte UTC o `null`; in lettura anche testo ISO |
| `person.address.street`, `.postcode`, `.city`, `.countryCode`, `.areaCode` | `address`, `postcode`, `city`, `countryCode`, `countryAreaCode` | paese di `common.countries`, provincia tra le sue aree |
| `person.phones[]`, `person.emails[]` | `telephone[]`, `email[]` | al più 10 ciascuno |
| `person.discountPercent` | `discount` | `Double` 0–100 o `null` |
| `person.associatedCompanyId` | `associatedCompanyId` | `ObjectId` (o testo in lettura) di un contatto con `companyName` o `null`; la copia `associatedCompany` che il POS salva **non si legge né si scrive** |
| `company.name` | `companyName` | |
| `company.vatNumber`, `company.taxCode` | `companyCode`, `companyCode2` | P.IVA e codice fiscale, maiuscoli |
| `company.address.*` | `companyAddress`, `companyPostcode`, `companyCity`, `companyCountryCode`, `companyCountryAreaCode` | come sopra |
| `company.phones[]`, `.emails[]`, `.faxes[]` | `companyTelephone[]`, `companyEmail[]`, `companyFax[]` | |
| `company.discountPercent` | `companyDiscount` | |
| `company.supplierPriceLists[]` `{ id, name, favorite }` | `companyLists[]` `{ id, name, favorite }` | gli `id` sono quelli che `products.suppliers[].companyLists[].id` cita; mappa fornitore ↔ prodotto in "products" |
| `eInvoicing.transmissionFormat` | `fattura_elettronica.formato_trasmissione` | `FPR12` o `FPA12` |
| `eInvoicing.channel` | `fattura_elettronica.identificativo` | `CD` o `PEC` |
| `eInvoicing.recipientCode`, `.pec` | `fattura_elettronica.codice_destinatario`, `.pec` | `''` per nessuno |
| `eInvoicing.paymentTerms`, `.paymentMethod`, `.taxRegime` | `fattura_elettronica.condizioni_pagamento`, `.modalita_pagamento`, `.regime_fiscale` | `TP01`–`TP03`, `MP01`–`MP23`, `RF01`, `RF02`, `RF04`–`RF19`; `''` per nessuno |
| `eInvoicing.administrationReference` | `fattura_elettronica.riferimento_amministrazione` | |
| `eInvoicing.splitPayment`, `.requirePurchaseOrderData` | `fattura_elettronica.split_payment`, `.richiedi_dati_ordine_acquisto` | booleani |
| `fidelityCards[]` `{ code, points }` | `fidelities[]` `{ code, points }` | `code` si scrive solo aggiungendo un elemento con zero punti o togliendolo per codice (un solo `updateOne` a pipeline che riparte dagli elementi del server, mai dall'array del client); `points` lo muovono le vendite (dal passo VS2 anche il nuovo backend, con `$inc` su `fidelities.$[card].points` e `arrayFilters` sul codice, **senza** guardia di non negatività: una vendita non si rifiuta mai) e le rettifiche (`$inc` su `fidelities.$[carta].points`, mai sotto zero), mai una scrittura del contatto | In lettura ogni elemento ha anche `advanced` (la carta di `fidelity_cards` con quel codice, vedi sotto), mai scritto. **Nessuna unicità del codice tra contatti** (più contatti possono avere la stessa carta).
| `services[]` `{ productId, duration }` | `services[]` `{ id, time }` | `id` `ObjectId` di un prodotto `type: service`, `time` `HH:mm` |
| `account.email`, `account.phone` | `account.email`, `account.telephone` | **`null`** quando vuoti (mai la chiave assente né `''`: il backoffice legacy legge `account?.email` e con la chiave assente il form non si salva più; gli indici univoci del legacy sono parziali su `$type: 'string'`, quindi `null` si ripete); `account.password` si scrive `null` solo alla creazione, `account.tokens` e la password esistente **mai** letti né toccati |
| `trashed`, `trashedAt` | `trash`, `trashDate` | |
| `createdAt`, `updatedAt` | `insertDate`, `updateDate` | il POS scarica per `updateDate` |
| `displayName` (calcolato) | `companyName`, altrimenti `name` e `surname` | la regola di `lookup/customers` |

Mai letti né scritti: `account.password`, `account.tokens`, `cGroup`, `associatedCompany` (copie spurie che il POS salva dentro il contatto) e ogni chiave sconosciuta (restano come sono). Un contatto nuovo ha tutte le chiavi sopra (liste vuote, `fattura_elettronica` completa con `FPR12`/`CD`, `fidelities: []`, `services: []`, `trash: false`, `insertDate` e `updateDate`), con `account: { email: null, telephone: null, password: null }`. Versione (`ETag`): HMAC dei campi posseduti con `fidelities` ridotto ai soli codici (il saldo non cambia la versione). Eliminazione definitiva: riferimenti controllati nelle collection elencate in "Collection dei database di gruppo lette dal nuovo backend".

## fidelity_cards — carte fedeltà avanzate (database del gruppo, collection legacy condivisa, passo F1)

Collection `legacy-write` (`FIDELITY_CARDS_OWNED_FIELDS`), nessun cestino. **Indice univoco `{ code: 1 }` (`code_1`, `unique`)**: è la definizione del legacy (`ms-fidelity-service`) e il nuovo backend la crea identica, così `createIndex` è idempotente: alla creazione del gruppo (onboarding, dopo il commit) e, se manca, prima della prima carta scritta (una volta per gruppo e processo; con doppioni esistenti non si crea, errore nel log senza i codici). Un `E11000` su `code` è `409 taken`. La ricerca di una carta per codice **senza contare gli spazi ai lati** del codice salvato (`findByCodes`, `codeTaken`) legge questo indice con tre ricerche puntuali invece di scorrerlo tutto (`doc/Technical-Guide.md` §17): vale finché la collection non ha una collation (non ne ha). Il legame con il contatto è **il codice** in `contacts.fidelities[].code` (nessun `customerId`). Un codice di un contatto è "avanzato" se esiste qui.

| API | Documento | Note |
|---|---|---|
| `id` | `_id` | |
| `code` | `code` | scritto solo alla creazione, mai cambiato |
| `cardTypeId` | `cardTypeId` | id di `groups.fidelity.cardsTypes[]`; `cardType` si calcola dal catalogo |
| `enabled` | `status` | booleano |
| `balance` | `balance` | `Double`, **mai** scritto con `$set` (creazione a parte): solo con l'aggiornamento a pipeline `$round($add)` delle rettifiche (2 decimali) o con le vendite |
| `points[]` | `pointsCollections.<idRaccolta>` | numeri; solo `$inc` (la creazione scrive i punti iniziali); le chiavi che non sono raccolte del gruppo restano |
| `totalPoints` | calcolato | somma delle raccolte attive |
| `contacts`, `contactsCount` | calcolati | contatti non cestinati con il codice in `fidelities[].code` |
| `createdAt`, `updatedAt` | `insertDate`, `updateDate` | `updateDate` cambia solo con `cardTypeId` e `status` |

Versione (`ETag`): `code`, `cardTypeId`, `status`. Chiavi sconosciute del legacy: conservate, mai lette.

## fidelity_cards_movements — storia delle carte avanzate (database del gruppo, collection legacy condivisa, passo F1)

Collection `legacy-write` (`FIDELITY_CARDS_MOVEMENTS_OWNED_FIELDS`) in **sola inserzione** di movimenti `manually` (mai modificati; inseriti nella stessa transazione della carta o del `$inc` che spiegano) e, dal passo K3, di movimenti `import`: il credito e i punti iniziali di una carta **creata dal file XLSX** (`doc/API.md` "Carte fedeltà avanzate: import ed export XLSX"), uno per componente, scritti nella transazione dell'importazione con `userId` di chi importa; `balance` e `points` con segno come per `manually`. Nessun indice nuovo. Dal passo VS2 il servizio `loyalty` vi inserisce anche i movimenti delle **vendite del nuovo backend**: `sale` (anche per resi e modifiche, con il segno) e `canceled_sale` (annullo), uno per il credito e uno per ogni raccolta toccata, con il nuovo campo **`saleId`** (`ObjectId` della vendita, `FIDELITY_CARDS_MOVEMENTS_OWNED_FIELDS`), `date` = data della vendita, `userId` dell'operatore e `storeKeyId` se c'è; scritti nella transazione della vendita, mai modificati. Le vendite del legacy vi scrivono gli stessi tipi, senza `saleId` garantito: si leggono.

| API | Documento | Note |
|---|---|---|
| `id` | `_id` | |
| `date` | `date` | `Date` |
| `type` | `type` | testo (`manually` per le rettifiche e i valori iniziali della creazione dal backoffice, `import` per i valori iniziali di una carta creata dal file XLSX; `sale` e `canceled_sale` li scrivono le vendite, dal passo VS2 anche questo backend, con `saleId`) |
| `balance` | `balance` | credito mosso, con segno (`0` se solo punti) |
| `points` | `points` | punti mossi, con segno (`0` se solo credito) |
| `collection` | `pointsCollectionId` | id testo di una raccolta o `null` |
| `operator` | `userId` | `ObjectId` dell'utente che ha scritto, risolto nel solo nome visualizzato; `null` per un movimento creato da una **chiave API pubblica** (passo K4) |
| (non esposto come id nell'API pubblica) | `apiKeyId` | `ObjectId` della chiave API pubblica che ha scritto il movimento (passo K4, solo con `userId` `null`); il nome si legge da `apiKeys` del common filtrato per gruppo; il legacy non lo legge né lo riscrive |
| `operator.store` (`true`, solo in `/v1`) | `storeKeyId` | `ObjectId` della chiave di negozio del server di punto vendita che ha scritto il movimento (passo K5; con `userId` = l'operatore dichiarato in `X-Operator-Id`): il backoffice può mostrarlo come fatto dalla cassa; non esposto nell'API pubblica; il legacy non lo legge né lo riscrive |
| (non esposto) | `saleId` | `ObjectId` della vendita che ha scritto il movimento (passo VS2, solo `sale` e `canceled_sale`): lo storno e il reso della vendita si calcolano da quello che la vendita ha già applicato; il legacy non lo riscrive |
| (non esposto) | `cardId`, `cardCode` | i movimenti si cercano per l'uno **o** l'altro |

## contacts_groups — gruppi di contatti (database del gruppo, collection legacy condivisa, passo K1)

Collection `legacy-write` (`CONTACTS_GROUPS_OWNED_FIELDS`): nessun cestino, nessun indice nuovo.

| API | Documento | Note |
|---|---|---|
| `id` | `_id` | |
| `name` | `name` | 1–100, non unico |
| `priceListId` | `priceListId` | id di un listino attivo del gruppo o `null` |
| `discountPercent` | `discountPercentage` | `Double` 0–100 o `null` |
| `contactsCount` (solo dettaglio) | calcolato | `contacts` con `cGroupId` uguale (`ObjectId` o testo), non cestinati, fino a 10.000 |
| `createdAt`, `updatedAt` | `insertDate`, `updateDate` | |

Eliminazione: rifiutata con `409` se un contatto (anche cestinato) ha `cGroupId` uguale o una promozione cita il gruppo in `conditions.contactsGroupsIds`.

## Collection dei database di gruppo lette dal nuovo backend
Sola lettura (`legacy-read`), solo con un accesso verificato al gruppo e sul cluster del gruppo:
| Collection | Perché | Campi usati |
|---|---|---|
| `products` | esistenza degli id di preferiti e promozioni; servizi del gruppo e verifica di `serviceIds`; letture compatte `lookup/products`; controllo dei riferimenti prima di eliminare un reparto, una marca o un attributo (passo C1: al massimo 20 prodotti, solo `_id`, `trash` diverso da `true`); dal passo C3 collection `legacy-write` (`PRODUCTS_OWNED_FIELDS`, sezione `products`) | `_id`, `trash`, `type` (`product`, `service`, `exempt`, `tobaccos`, `games`, `monopoly`), `name` (oggetto per lingua), `brandId` (ObjectId), `attributes` (array di id di attributi), `prices[].taxData.department` (numero del reparto dell'aliquota) |
| `products_categories` | esistenza delle categorie nei cataloghi del gruppo; lettura compatta `lookup/product-categories`; dal passo C2 collection `legacy-write` gestita da `/product-categories` (vedi la sua sezione) | `_id`, `trash`, `name` (oggetto per lingua) |
| `contacts` | esistenza dei clienti nelle promozioni; letture compatte `lookup/customers` e `lookup/suppliers` (solo `_id`, `trash`, `customer`, `supplier`, `companyName`, `name`, `surname`, `companyLists`: mai email, telefoni, indirizzi); dal passo K1 collection `legacy-write` gestita da `/contacts` (vedi la sua sezione); `contactAssociations` per l'eliminazione di un altro contatto (solo `_id`, filtro su `associatedCompanyId`) | tutti i campi di `CONTACTS_OWNED_FIELDS` per il dettaglio, `_id` per i controlli |
| `contacts_groups` | esistenza dei gruppi di contatti nelle promozioni; lettura compatta `lookup/contact-groups`; dal passo K1 collection `legacy-write` gestita da `/contact-groups` (vedi la sua sezione) | `_id`, `name`, `priceListId`, `discountPercentage`, `insertDate`, `updateDate` (nessun flag di cestino) |
| `fidelity_cards`, `fidelity_cards_movements` | dal passo F1 `legacy-write` (sezioni qui sopra); lette anche dai contatti (`advanced` di `fidelityCards[]`, la rettifica dei punti del contatto) e per rifiutare l'eliminazione di un tipo di carta o di una raccolta punti in uso | `code`, `cardTypeId`, `status`, `balance`, `pointsCollections` |
| `documents` (passo VS3) | oltre a quanto segue: letto dal servizio di numerazione (massimo di `number` per azienda, tipo, sezionale e anno; `progressivo_invio` dell'ultimo documento della serie e massimo di `fattura_elettronica.progressivo_invio` delle sole fatture e note di credito dell'azienda nell'anno; `limit 1`, `maxTimeMS`); due indici non univoci di supporto, sezione `document_counters` | `companyId`, `type`, `prefixSuffix`, `number`, `date`, `fattura_elettronica.progressivo_invio` |
| `calendar` | **`legacy-write` dal passo CAL** (`CALENDAR_OWNED_FIELDS`): eventi e appuntamenti del modulo calendario (forma e indici in `doc/Technical-Guide.md` §18; il passo K1 la legge ancora per `calendar.customerId`). Indici creati dal nuovo backend: `placeId_1_start_1`, `services.staffSelected_1_start_1` | `_id`, `placeId` + `start`/`end`, `services.staffSelected` (ogni id come `ObjectId` **e** come testo esadecimale) |
| `calendar_locks` | **nuova** (`ownership: 'new'`, passo CAL): serrature dei controlli anti-doppia prenotazione, `_id` = `<placeId>:<YYYY-MM-DD>` o `staff:<userId>:<YYYY-MM-DD>`, campi `claims` e `updateDate`; indice TTL `updateDate_1_ttl` a 90 giorni | solo per `_id` |
| `documents` | **sola lettura**, solo per rifiutare l'eliminazione definitiva di un contatto che citano (passo K1): una ricerca per id alla volta, `limit` 20, `maxTimeMS` 5 s (`503` oltre: l'eliminazione non procede). Nessun indice creato né scrittura. `documents` del gruppo è un'altra collection di quella della coda di invio (database `queue`, stesso nome) |
| `pos_gameswin` (passo ST9) | vincite dei giochi (tabacchi, giochi e monopolio) di un punto vendita, **collection del legacy**: il backend non la legge né la scrive (dichiarata `legacy-read`), la legge solo `stats-service` (sola lettura sul nodo analytics) per le statistiche, con una proiezione allowlist dei quattro campi usati. **Indice creato dal nuovo backend** (come per `sales` e `documents`, non univoco, nessun dato): `{ placeId: 1, date: 1 }` (nome `placeId_1_date_1`), a runtime alla prima query di statistiche del gruppo, all'onboarding e con `npm run ensure:stats-indexes`; in produzione la collection aveva solo l'indice su `_id` (79 documenti in tutto al 2026-12-01 in 4 gruppi, 17 senza `productId`) | `placeId` (`ObjectId` o testo), `productId` (`ObjectId` o testo; assente, `null` o vuoto: "vincita senza gioco"), `amount` (numero; un valore non numerico vale 0), `date` (istante UTC in cui la vincita è pagata). Mai letti: codice a barre, utente, identificativo temporale e ogni altro campo |
| `logs_rooms` (passo ST10) | log delle sale di un punto vendita (cancellazioni di prodotti, di tavoli e di consegne, cambi di prezzo e di quantità, sconti sul totale...), **collection del legacy** che li scrive e li tiene **circa 30 giorni**: il backend non la legge né la scrive (dichiarata `legacy-read`), la legge solo `stats-service` (sola lettura sul nodo analytics) per il report avanzato, con una **proiezione allowlist** dei campi usati. **Dal passo RS** la legge anche il modulo `rooms-log` del backend (registro sale: elenco ed export CSV, `doc/API.md` "Registro sale"), sempre in sola lettura, con una propria proiezione allowlist: oltre ai campi sotto, `companyId`, `log.message`, `log.modification`, `log.product.name`, `log.checkout.table.originalTable.{id,name,roomId}`, `log.checkout.discountPercentage`, `log.checkout.discountValue`, `log.checkout.customerType`, `log.checkout.customer.{name,surname,companyName}` (solo per il nome visualizzato), `log.checkout.delivery.date`, `log.checkout.orderingSequentialNumber`, gli stessi campi del tavolo in `log.fromCheckout` e `log.toCheckout`, `log.products[].{name,qt}` (primi 50) e `log.reservation.{dateFrom,seats}`. **Indice creato dal nuovo backend** (non univoco, nessun dato): `{ placeId: 1, date: 1 }` (nome `placeId_1_date_1`), a runtime alla prima query di statistiche del gruppo, all'onboarding e con `npm run ensure:stats-indexes` (il quarto indice delle statistiche); in produzione la collection aveva solo `_id` e `{ date: -1 }` (947 gruppi con la collection, circa 2,13 milioni di documenti al 2026-12-01). Operazioni viste: `closing_table`, `print_prebilling`, `move_products`, `auto_delete_table`, `delete_product`, `delete_saved_checkout`, `discount_on_total`, `delete_table`, `rework_sale_table`, `quantity_change`, `price_change`, `rework_sale`, `delivery_takeaway_delete`, `unlock_table`, `delivery_takeaway_delete_product`, `request_prebilling`, `table_reservation_delete` | `placeId` (`ObjectId` o testo), `date` (istante UTC dell'operazione), `userId` (utente che l'ha eseguita), `log.operation` (testo), `log.product.qt` (numero, quantità cancellata o modificata), `log.product.price.taxed` (prezzo con IVA, numero), `log.product.sent` (booleano: prodotto già inviato), `log.checkout.finalTotalCheckout` e `log.checkout.finalTotalCheckoutWithoutDiscount` (totali del conto, numeri), `log.checkout.table.status` (`PREBILLING`...), e `log.checkout.products.sent` letto **solo** per calcolare nello stesso stadio un booleano «almeno un prodotto del conto era inviato» (l'array dei prodotti non esce dallo stadio). Un numero non numerico o non finito vale 0. Mai letti: nomi di prodotti, clienti, dispositivi e ogni altro campo |
| `sales` | **`legacy-write` dal passo VS4a** (`SALES_OWNED_FIELDS`, sezione sotto; `legacy-read` per i passi K1 e V1). Dal passo K1 per rifiutare l'eliminazione definitiva di un contatto (`customer._id`, `appointment.customerId`); dal passo V1 anche dal modulo `sales` (sezione sotto: elenco, riepilogo e dettaglio, con `sales:read` e il perimetro del ruolo). **Indici creati dal nuovo backend**: `{ customer._id: 1, date: 1 }` parziale (V1; dal 2026-12-09 è lo stesso indice del CRM, non più il `{ customer._id: 1, date: -1 }` non parziale) e, dal passo VS4a, `floodCloud.key_1` (univoco parziale) e `timestampId_1` (sezione sotto) | `_id`; filtri su `sales.customer._id` e `sales.appointment.customerId`, `documents.counterpart._id`, `calendar.customerId`, `table_reservation.customerId`, `warehouse.supplierId` (ogni id come `ObjectId` **e** come testo esadecimale; la collection `warehouse` è scritta dal servizio `stock`, sezione sotto) |
| `rooms` (passo TV2) | **`legacy-write`** (`ROOMS_OWNED_FIELDS`, sezione `rooms`): i conti aperti dei tavoli del POS, letti da elenco, riepilogo e dettaglio dello stato dei tavoli (`tableStates:read`, con il perimetro del ruolo) e cancellati **per punto vendita** (`tableStates:clear`); distinta da `places.rooms[]`; dal passo TV3 scritta anche dal server di punto vendita (`PUT`/`DELETE` con la chiave di negozio) con il conto ridotto e `floodCloud`, due indici creati a runtime e all'onboarding (eccezione approvata, sezione `rooms`) | backoffice: `_id` (solo `ObjectId`), `companyId`, `placeId` (`ObjectId` **e** testo), `table.*`, `finalTotalCheckout`, `savedTimestamp`, `products[]`, `customer` (solo il nome); mai `device`, `payments` né `floodCloud`. Server di punto vendita: il conto ridotto (le chiavi di `CHECKOUT_KEYS`), `companyId`, `placeId`, `floodCloud` |
| `integration_orders` (passo OI) | **`legacy-write`** (`INTEGRATION_ORDERS_OWNED_FIELDS`, sezione `integration_orders`): gli ordini delle integrazioni (consegna, asporto, ordinazione al tavolo), letti dal backoffice (`integrationOrders:read`, con il perimetro del ruolo) e letti, scritti e cancellati dal server di punto vendita per il proprio punto vendita; `requestRaw` mai letto; più `products` (solo i nomi) e le copie dei punti vendita per il dettaglio | `placeId`, `provider`, `reference`, `tableId`, `customer`, `products`, `payments`, `received`, `canceled`, `insertDate`, `floodCloud` |
| `table_reservation` (passi PT e PT2) | **`legacy-write`** (`TABLE_RESERVATION_OWNED_FIELDS`, sezione `table_reservation`; era `legacy-read` per il passo K1, che la cita ancora per `customerId` nell'eliminazione di un contatto): le prenotazioni dei tavoli, lette da elenco, riepilogo e dettaglio (`tableReservations:read`, con il perimetro del ruolo) e, con la chiave di negozio, scritte, rilette e cancellate **per `timestampId`** dal server di punto vendita (passo PT2); **tre indici creati a runtime** e all'onboarding (eccezione, come per `rooms`) | backoffice: `_id` (solo `ObjectId`), `placeId` (`ObjectId` **e** testo), `dateFrom`, `duration`, `seats`, `status`, `provider`, `tables[]`, `contact.{name,surname,aggregatedName,telephone,email}`, `customerId`, `notes`, `preferences[]`, `reference`, `received`, `insertDate`, `updateDate`; in più `places.rooms[]` (copie del gruppo) per i nomi |
| `store_events` (passo OP1) | **nuova** (`ownership: 'new'`): il registro degli eventi per il server di punto vendita: `placeId`, `seq` (contiguo per punto vendita), `type` (`order.created`, `order.canceled`, `tableReservation.created`, `tableReservation.updated`, `tableReservation.canceled`; dal passo PG2 `tableQrKey.rotated` e `tableQr.tableRegenerated`; dal passo PG4 `tablePayment.held`, `tablePayment.released` e `tablePayment.confirmed`), `resourceKind` (`order`, `tableReservation`, `tableQr`; dal passo PG4 `tablePayment`, con `resourceId` l'id di un documento di `table_payments`), `resourceId`, `occurredAt`. **Nessun dato personale.** Indici creati a runtime (prima della prima scrittura) e all'onboarding: `{ placeId, seq }` **univoco**, `occurredAt` **TTL** di 14 giorni |
| `store_event_counters` (passo OP1) | **nuova** (`ownership: 'new'`): `{ _id: placeId, lastSeq }`, incrementato **nella stessa transazione** che inserisce l'evento e scrive la risorsa: per questo non nascono né buchi né doppioni. Nessun indice oltre `_id` |
| `products` (passo K1) | il controllo dei riferimenti di un contatto: `suppliers[].id`, `lastAveragePrice.lastSupplierId` (anche prodotti cestinati) e i listini fornitore citati `suppliers[].companyLists[].id` (solo non cestinati); i servizi di un contatto (`type: service`) | `_id`, `type`, `trash`, `suppliers.id`, `suppliers.companyLists.id`, `lastAveragePrice.lastSupplierId` |

## sales — vendite del punto vendita (database del gruppo, passi V1 e VS4a)
Collection del **legacy**, `legacy-write` dal passo VS4a (scrittura: sezione "Scrittura" in fondo a questa); fino al V1 il documento lo ricostruisce solo il server legacy alla sincronizzazione del POS (`ms-sales-service`, `insertOne`); la lettura (V1) è sempre filtrata dal perimetro del ruolo (CA: `companyId` nelle proprie aziende; PA: `placeId` nei propri punti vendita), con proiezioni fisse, `maxTimeMS` 5 s (`503` oltre) e un limite a ogni lettura. Gli importi sono in **unità di valuta** (numeri a virgola mobile, nessun campo valuta: la valuta è una per gruppo), `date` è un istante UTC. Una lettura è **tollerante**: un campo mancante o di tipo sbagliato (compreso un `NaN`) vale `null`, `0` o `[]`.

| Campo letto | Uso |
|---|---|
| `_id`, `date` | id e istante della vendita; ordine dell'elenco (`date` e `_id` decrescenti) e filtro del periodo; senza una `date` valida la vendita non si legge mai |
| `receiptType` | `receipt`, `invoice`, `charge`; `partitioned` (conto madre di un tavolo diviso) è **sempre escluso** da elenco, riepilogo e dettaglio |
| `sType` | vendita non fiscale ("Preventivo"): è fiscale solo con `false`, `null` o campo assente, ogni altro valore (anche `"true"`, `1`) è non fiscale; esclusa di default da elenco, riepilogo e dettaglio (`nonFiscal=exclude`) |
| `fiscalState` | `''`/assente, `canceled` (esclusa dal riepilogo), `refunded` (anche un reso parziale) |
| `refund[]` | `fiscalReceiptInfo.reportNumber/number/date/amount` del reso, `returnedGoodsValue.priceTaxed` (importo reso, sottratto dal riepilogo) |
| `status` | `invoiced` = scontrino incluso in una fattura differita (TD24) |
| `fiscalReceiptInfo` | `reportNumber`, `number` (numero della vendita), `date`, `amount` |
| `unpaid`, `finalTotalCheckout`, `finalTotalTaxable`, `finalTotalTax` | importo non pagato e totali (`finalTotalCheckout` è il totale della vendita) |
| `cashAmount`, `electronicAmount`, `chequeAmount`, `ticketsAmount`, `paymentDiscountAmount` | pagamenti (`paymentDiscountAmount` = credito fidelity) |
| `adjustmentType`, `discountPercentage`, `discountValue` | sconto o maggiorazione sul totale |
| `companyId`, `placeId` | perimetro e filtri; `ObjectId` (confrontati anche come testo, dati vecchi) |
| `userId` | l'operatore: il nome si legge dagli utenti del gruppo (`common.users`, `groupId` della vendita, una lettura per pagina) |
| `device.settings.name`, `table.originalTable.name` | cassa e tavolo (solo i nomi); il tavolo è anche un filtro (passo DOC9a) |
| `hotel.roomName` | la camera di un addebito: colonna e filtro `room` (passo DOC9a); **dell'oggetto `hotel` si legge solo questo** |
| `updateDate`, `floodCloud.operations.kind` | la versione della vendita nella riga (passo DOC9a, già nel dettaglio) |
| `customer._id` | il cliente (filtro `contactId` e indice, `ObjectId` e testo); `customer.companyName/name/surname`: **copia** del contatto, solo per il nome visualizzato (i testi nel formato cifrato del legacy non si mostrano) |
| `products[]` | righe del dettaglio: `_id`, `code`, `name` (oggetto per lingua), `qt`, `price.taxed`, `price.discount`, `selectedVariants.{plus,minus,info}[].name/qt` |
| `fidelityCard.code`, `savedCheckoutsNote` | carta fedeltà e nota del dettaglio |

**Mai letti dal modulo di lettura (V1):** `lotteryId`, `delivery`, `reservation`, `hotel` (salvo `hotel.roomName`, dal passo DOC9a), `posTerminalId`, `tickets`, `appointment`, `customer.*` oltre al nome, `device.companyData/placeData`, e le forme dismesse (`paymentType`, `cashAmountValue`, `XML`; `returnedGoods` si legge solo nei resi del nuovo backend, VS4a).

**Indici.** Il legacy crea (a ogni vendita sincronizzata) `timestampId`, `companyId`, `placeId`, `date`, `{ sType, date }`, un composto multikey e `{ receiptType, sType, date: -1 }`; **nessuno su `customer._id`**. Per gli acquisti di un cliente il nuovo backend crea **un solo indice**, lo stesso del CRM (paragrafo sotto): **`{ customer._id: 1, date: 1 }`**, nome **`customer._id_1_date_1`**, non univoco e **parziale** (`{ 'customer._id': { $exists: true } }`). Fino al 2026-12-09 il modulo `sales` ne creava un secondo, `{ customer._id: 1, date: -1 }` (nome `customer._id_1_date_-1`, **non** parziale: una chiave per ogni vendita, anche senza cliente): **non si crea più** e, dove esiste, il backend lo elimina a runtime una volta costruito il parziale (dal 2026-12-10; `explain` conferma che elenco, riepilogo e ricerca del punto vendita per cliente usano il parziale, perché un'uguaglianza o un `$in` di id su `customer._id` implica la condizione parziale); dove esiste **resta** (nessuna eliminazione automatica: va tolto a mano fuori orario, `doc/Technical-Guide.md` §17). **Dal 2026-12-10** il modulo `sales` crea anche l'indice dell'elenco e dell'export, **`{ date: -1, _id: -1 }`**, nome **`date_-1__id_-1`**, non univoco e non parziale (`SALES_LIST_INDEX`: è l'ordinamento di elenco ed export; con `explain` una pagina legge l'indice in ordine e si ferma al limite, senza `SORT`). I due indici si creano **a runtime**, ciascuno per conto suo, al primo elenco, riepilogo o export delle vendite di un gruppo, con o senza `contactId` (una volta per gruppo e per processo, senza far attendere la richiesta, che fino a costruzione finita prosegue con il piano di prima; anticipabili con `npm run ensure:stats-indexes`; `IndexBuildAlreadyInProgress` e gli indici equivalenti già presenti sono `info` nel log, ogni altro errore è `error` con il gruppo e mai dati) e alla creazione del cliente (onboarding, come l'indice delle carte). È la prima eccezione, decisa dall'utente, alla regola "nessun indice sulle collection delle vendite del legacy".

**Indice parziale del CRM** (passo ST13b). Il CRM legge **tutto lo storico** delle vendite con un cliente: senza indice, nei gruppi più grandi (milioni di vendite) la lettura supera i 5 minuti. Il backend crea `{ customer._id: 1, date: 1 }`, nome **`customer._id_1_date_1`**, non univoco e **parziale** (`partialFilterExpression: { 'customer._id': { $exists: true } }`): contiene solo le vendite la cui copia del cliente ha un id (circa il 2–3% delle vendite in produzione) e quindi resta piccolo. Una query lo usa solo se il suo `$match` contiene **lo stesso predicato costante** `{ 'customer._id': { $exists: true } }`, che la lettura del CRM scrive sempre (poi, a parte, il filtro sul tipo: `ObjectId` o testo); non si usa nessun `hint`. Si crea come gli altri indici delle statistiche (`stats.indexes.ts`): alla prima query di statistiche o di CRM del gruppo (senza attenderlo), all'onboarding e con `npm run ensure:stats-indexes`, **non** all'avvio per tutti i gruppi. Seconda eccezione, decisa dall'utente (2026-12-02), alla regola sugli indici delle vendite; il registro `legacy-read` non cambia.

**Difetti noti del legacy.** Le vendite con un cliente creato al volo al POS restano senza `customer._id` (non compaiono tra gli acquisti di un cliente: per la migrazione serve una decisione, fuori dal passo V1). Uno scontrino incluso in una fattura differita (TD24) può contare due volte nei totali.

### Scrittura delle vendite (passo VS4a)
Il servizio `modules/sales/sales.write.service.ts` **inserisce** vendite intere nella forma del `insertOne` del legacy, ne **modifica** i soli campi posseduti (`SALES_OWNED_FIELDS`: i nomi del legacy, più `floodCloud`; `status` solo per segnare `invoiced` una vendita raccolta da una fattura riepilogativa, passo VS5, e per riportarlo a `null` con l'azzeramento di «fatturato», passo DOC9a: scrittura condizionata che imposta anche `updateDate`, senza toccare `floodCloud`) e **elimina** una vendita non fiscale (`sType`). Le righe non si modificano mai dopo l'inserimento. Il legacy continua a leggere e scrivere gli stessi documenti: non legge né riscrive `floodCloud` (il suo `updateOne` ha un elenco di `$set`).

Campi della vendita scritti dal nuovo backend, con i tipi: `_id`, `companyId`, `placeId`, `userId` (`ObjectId`; `userId` anche `null`), `timestampId` (testo), `customer` (copia del contatto per allowlist, o `null`), `customerType` (`1` persona, `2` azienda, `null`), `lotteryId`, `fidelityCard` (`{ code }` o `null`), `products[]` (righe ridotte all'allowlist `LINE_FIELDS` + identità dal catalogo, vedi `doc/Store-API.md` §4.11), `refund[]` (reso: `timestampId`, `date`, `userId`, `returnedGoods[]` con `index` e `returnedQt`, `returnedGoodsValue { totalNoTax, taxValue, priceTaxed }`, `fiscalReceiptInfo`; annullo: `canceled: true`, `timestampId: null`), `returnedGoods` e `returnedGoodsValue` (l'ultimo reso), `receiptType`, `paymentTypeId`, `specificPayments`, `cashAmount`, `electronicAmount`, `ticketsAmount`, `tickets` (`[{ id, name, amount, quantity }]`, `id` testo dell'emittente o `null`), `chequeAmount`, `paymentDiscountAmount`, `unpaid`, `posTerminalId`, `adjustmentType`, `discountType`, `discountPercentage`, `discountValue`, `date` (`Date`), `checkoutSessionStartedAt`, `finalTotalTaxableWithoutDiscount`, `finalTotalTaxWithoutDiscount`, `finalTotalTaxable`, `finalTotalTax`, `finalTotalCheckout`, `finalTotalCheckoutWithoutDiscount`, `device { settings { id, name, serialNumber, driver }, companyId, placeId }` (gli id come testo, come il POS legacy), `table { originalTable { id, name, roomId }, startDate, covers, partition }`, `appointment`, `savedCheckoutsNote`, `fiscalReceiptInfo { date, number, amount, reportNumber }`, `fullMeal`, `delivery`, `reservation`, `hotel`, `fiscalState` (`''`, `refunded`, `canceled`), `sType`, `insertDate`, `updateDate` (`null` alla creazione).

**`floodCloud`** (un solo oggetto, il resto resta del legacy):

| Campo | Contenuto |
|---|---|
| `v` | versione della forma (1) |
| `key` | `<placeId>|<timestampId>` (testo), **solo** per le vendite create dal nuovo backend; non per quelle adottate dal legacy |
| `createdBy` | `{ kind: 'store', storeKeyId }`, `{ kind: 'user', userId }` o `{ kind: 'legacy' }` (vendita adottata) |
| `bodyHash` | sha256 del corpo normalizzato della creazione, per riconoscere un duplicato con corpo diverso |
| `serverCheck` | `{ checkedAt, status: 'ok'/'differences', totals[{field,pos,server}], lines[{index,code,pos?,server?}] (≤ 100), linesTruncated }`; `null` per una vendita adottata non ancora rettificata |
| `anomalies[]` | `{ at, operation, source: 'sale'/'stock'/'loyalty', code, productId?, collectionId?, type? }`, al più 200 (le ultime) |
| `loyalty` | `{ applied, full, cardCode }`: gli effetti sulle carte realmente applicati e quelli dell'intera vendita (`{ advanced: { cardId, code, balance, points }, simple: { code, points, contactId } }` o `null`) |
| `operations[]` | `{ kind: 'create'/'amend'/'refund'/'cancel'/'delete', at, by, ref }`, al più 200 |
| `legacy` | per una vendita adottata: `{ adoptedAt, stockBaseline[], refundCount }` (la baseline è lo stato di magazzino già applicato dal legacy, `{ placeId, storageId, productId, companyId, value }`); altrimenti `null` |
| `cancellation` | `{ date, userId, fiscalReceiptInfo }` dopo un annullo, altrimenti `null` |
| `totalsBy` | solo `'server'` (dal passo DOC4a, fattura fatta a mano dal backoffice): i totali li ha calcolati il motore dei documenti e il controllo aritmetico giudica sconto e maggiorazione sull'imponibile; assente per le vendite del punto cassa |
| `warehouse` | `{ storageId, ruleId }` (dal passo DOC4a): il magazzino e la regola scelti per lo scarico della fattura, riusati da reso e annullo della vendita; assente se non scelti |
| `splitPayment` | solo `true` (dal passo DOC4a): fattura fatta a mano con scissione dei pagamenti; i pagamenti della vendita sono il totale meno l'IVA e il controllo li giudica così; assente altrimenti |

**Pagamenti della fattura fatta a mano (DOC4a).** Come nel legacy i pagamenti sono esatti: la somma degli importi per tipo è il totale, o con la scissione dei pagamenti il totale meno l'IVA, e `unpaid` è sempre `0` (l'IVA della scissione non è un non pagato, resta fuori dai pagamenti). Con la scissione la vendita porta `floodCloud.splitPayment: true` e il controllo aritmetico (`serverCheck`) giudica i pagamenti contro `finalTotalCheckout − finalTotalTax`.

**`receiptType`.** Oltre a `receipt`, `invoice` e `charge` il nuovo backend scrive `partitioned` (la vendita madre di un tavolo diviso, con i prodotti veri); non ha effetti di fidelity. **`refund[]`**: al più 200 elementi per vendita (limite di dimensione, `409 refundsLimit`).

### sales_tombstones — lapidi dei preventivi eliminati (database del gruppo, collection nuova, passo VS4a)
`ownership: 'new'`. Un documento `{ _id, key, saleId, deletedAt }` per ogni vendita non fiscale eliminata: `key` è `<placeId>|<timestampId>` (la stessa di `floodCloud.key`), `saleId` l'id che aveva, `deletedAt` l'istante. Scritto nella stessa transazione dell'eliminazione (storno di magazzino e fidelity incluso), mai modificato né cancellato. Una creazione con quella chiave non ricrea nulla e risponde `200` con `{ status: 'deleted', saleId, timestampId }`. Indice **univoco** `key_1`, creato a runtime con quelli delle vendite e all'onboarding (mai dichiarato nel registro); senza indice univoco verificato con `listIndexes` nessuna vendita viene salvata (`503`).

**Indici creati dal nuovo backend** (a runtime alla prima scrittura di un gruppo e all'onboarding; mai dichiarati nel registro): `floodCloud.key_1` **univoco e parziale** (`partialFilterExpression: { 'floodCloud.key': { $type: 'string' } }`: non vincola le vendite del legacy, che può avere doppioni di `(placeId, timestampId)`) e `timestampId_1` (non univoco, lo stesso nome e chiave che il legacy crea a ogni vendita: nessun effetto dove c'è già; serve alla ricerca per `timestampId` e alla ricerca della vendita del legacy). Senza l'indice univoco la creazione di una vendita risponde `503`.

## rooms — conti aperti dei tavoli (database del gruppo, collection legacy condivisa, passi TV2 e TV3)
Collection del **legacy**, `legacy-write` (`ROOMS_OWNED_FIELDS`: le chiavi di stato del conto, `companyId`, `placeId`, `floodCloud`). È lo **stato operativo dei conti aperti** (il POS ne ripristina i tavoli dal cloud, "roomsDownload": è anche il suo **backup**), **distinta da `places.rooms[]`**, che è la *configurazione* di sale e tavoli. Un documento per tavolo con un conto aperto: il conto completo come lo tiene il POS (forma `ICheckout`, circa 70 campi, con i sottotavoli in `table.subtables[]`, id `<idTavolo>-<n>`). Il legame con la configurazione è `table.originalTable.roomId` = `places.rooms[].id` e `table.originalTable.id` = `places.rooms[].tables[].id`. Lo scrive il legacy con `POST …/ms/rooms/sync-status` (l'API key del gruppo): il primo blocco cancella **tutti** i conti del punto vendita, i successivi li inseriscono, quindi gli **`_id` cambiano a ogni sincronizzazione** (non atomico).

**Eliminazione definitiva del punto vendita (chiusura TV5):** `deleteTrashed` dei punti vendita cancella, nella stessa transazione, tutti i documenti con quel `placeId` (`ObjectId` o testo): i conti di un punto vendita che non esiste più non si potrebbero più pulire dal backoffice.

**Passo TV2 (backoffice):** il nuovo backend **legge** (elenco, riepilogo, dettaglio) e **cancella i conti di un punto vendita**; non inserisce né modifica nulla (la scrittura è del server di punto vendita, passo TV3, sotto; `doc/Tasks.md` §9-quindecies). Le letture sono sempre filtrate dal perimetro del ruolo (CA: `companyId` nelle proprie aziende; PA: `placeId` nei propri punti vendita), con proiezioni fisse, `maxTimeMS` 5 s (`503` oltre) e un limite a ogni lettura. Letture **tolleranti**: un campo mancante o di tipo sbagliato vale `null`, `0` o `[]`.

| Campo letto | Uso |
|---|---|
| `_id` | id del conto; **solo gli `ObjectId`** si leggono (un conto con `_id` testuale, che il `sync-status` può scrivere, è ignorato da elenco, riepilogo e dettaglio); secondo criterio dell'ordine |
| `companyId`, `placeId` | perimetro e filtri; `ObjectId` **o testo esadecimale** (confrontati sempre in entrambe le forme). Sono i campi posseduti dal backend: nelle scritture di TV3 si scrivono come `ObjectId` |
| `table.originalTable.id`, `.roomId`, `.name`, `.seats` | tavolo e sala (testo `[a-z0-9]` di 25–32 caratteri, uguale agli id di `places.rooms[]`), nome e posti configurati; `.name` ordina l'elenco, `.roomId` è un filtro |
| `table.status` | stato: `FREE`, `BUSY`, `PREBUSY`, `RESERVED`, `PREBILLING_REQUEST`, `PREBILLING`, `WAITING`, `WAITING_PAYMENT`, `ENDMEAL`, `LOCKED_PRODUCTS`, `PAID`; filtro `status` |
| `table.startDate` | apertura del tavolo: nei dati reali è **testo** (non una data); si legge come testo, data o epoch |
| `table.note`, `table.userId` | nota e operatore (il nome si legge dagli utenti del gruppo, `common.users` con il `groupId` del gruppo, una lettura per richiesta) |
| `table.subtables` | solo il numero di elementi (`subtablesCount`) |
| `finalTotalCheckout` | totale del conto (`total`); secondo criterio di ordinamento e somma del riepilogo; solo se è un numero finito |
| `savedTimestamp` | ultimo salvataggio del POS, **`Double` in millisecondi** (non una data); diventa `updatedAt` |
| `products[]` | righe: `code` (`000-seats` = coperti, `000-service` = servizio), `name` (oggetto per lingua), `qt`, `price.taxed`, `exit`, `sent` (`true`, `false`, assente, o `null` = riga bloccata), `variant.status`, `selectedVariants.{plus,minus,info}[].name/qt/price.taxed`. I **coperti** e i totali dell'elenco si calcolano **nell'aggregazione**: le righe (fino a 1.334 per conto) non lasciano il database se non nel dettaglio |
| `customerType`, `customer.name/surname/companyName` | solo il **nome visualizzato** del cliente; i testi nel formato cifrato del legacy non si mostrano |

**Mai letti:** `payments`, `transactions`, il resto di `customer`, `fidelityCard`, `delivery`, `hotel`, `reservation`, `appointment`, `eReceipt`, `metadata`, `floodCloud` e, soprattutto, **`device`**. Ogni conto contiene l'intero `device` del POS, **comprese le credenziali dei provider** (`device.placeData.integrations`: valorizzate in 14 conti in produzione al 2026-12-04): il backend non lo legge mai, né lo proietta, né lo restituisce.

**Passo TV3 (server di punto vendita, chiave di negozio): il documento scritto dal nuovo backend.** Un documento per tavolo, nella **forma del legacy** (il vecchio backoffice e il ripristino del POS continuano a leggerlo): il conto **ridotto** a un'allowlist (§ "Cosa si conserva" in `doc/Store-API.md` §4.12) più `companyId` e `placeId` come **`ObjectId`**, ricavati dalla chiave di negozio, mai dal corpo, e `floodCloud`:

| Campo | Valore scritto |
|---|---|
| chiavi del conto (`ROOMS_OWNED_FIELDS` = `CHECKOUT_KEYS`) | le chiavi di stato del primo livello di `ICheckout` (senza `device`, con `savedTimestamp`) con il valore come arriva, anche `null` o vuoto; `table` intero; `products[]` e `returnedGoods[]` ridotti allo **stato della riga** (identità e testi, `price` intero, stato, composizione scelta fino a 3 livelli); `customer` ridotto ai campi letti dal POS (senza `birthDate`); da `metadata`, `transactions[]` e `payments[]` tolti `metadata.document`, `transactions[].cardPan` e `payments[].metadata.mac` |
| `companyId`, `placeId` | `ObjectId` dalla chiave |
| `floodCloud.v` | versione del formato, oggi `1` |
| `floodCloud.key` | `<placeId>\|<tableId>` (testo): la chiave naturale del tavolo, **solo** dei documenti scritti da questo backend |
| `floodCloud.savedAt` | istante di salvataggio dichiarato dal POS (`savedAt` della busta, ms): l'ordine delle scritture del tavolo; un `PUT` con `savedAt` uguale o minore è `stale` e non scrive |
| `floodCloud.storeKeyId` | `ObjectId` della chiave di negozio che ha scritto |
| `floodCloud.billId` | testo \| `null` (passo PG2): l'**id canonico del conto** per il QR variabile dei tavoli, cioè `checkout.timestampId` quando è un testo `^[A-Za-z0-9_-]{1,64}$`, altrimenti `null` (il `PUT` non rifiuta quel conto, ma esso non ha un QR variabile). I documenti scritti prima del passo non hanno il campo: non risolvono alcun QR finché il POS non risalva il tavolo. Lo legge `modules/table-qr` per i conti aperti di un punto vendita: filtro `floodCloud.billId` di tipo testo e `table.originalTable.id` senza suffisso di sottotavolo (`-N`), ordine `floodCloud.savedAt` e `_id` decrescenti, al più 200 (proiezione dei soli due campi). Nessun indice nuovo: usa quello su `placeId` |
| `floodCloud.rev` | intero ≥ 1 (passo PG3): la **revisione del conto**, scritta dal `PUT` del negozio nella stessa scrittura atomica che sostituisce il documento (pipeline `$replaceWith`: `rev` = quello salvato più uno se è un numero, altrimenti `1`; `1` alla prima scrittura del tavolo, che riparte da 1 per un conto nuovo). Un `PUT` `stale` non scrive e non la muove. I documenti scritti prima del passo non l'hanno (letta come `0`). Compone l'`ETag` `"<ref>.<rev>"` della lettura del conto per gli integratori (`doc/API.md`, `POST /partner/v1/table-codes/bill`); non esce da nessuna route della cassa. Proiettata da `modules/table-bills` insieme a `floodCloud.key`, `billId` e `savedAt`. Nessun indice nuovo |

Mai salvati: `device` (l'intera configurazione del POS, credenziali dei provider comprese), `tableFromParent`, `localSavedTimestamp`, le chiavi sconosciute, i campi del catalogo delle righe e il resto dell'anagrafica del cliente. Il documento si **sostituisce** per intero (`updateOne` con upsert e pipeline `$replaceWith` sul filtro `{ placeId, floodCloud.key }`, `_id` conservato, ogni valore come `$literal`, `floodCloud.rev` aumentato di uno nella stessa scrittura), mai si fonde. Nello stesso `PUT`, in una transazione, si **eliminano i documenti del legacy dello stesso tavolo** (`placeId` come `ObjectId` o testo, `table.originalTable.id` uguale, senza `floodCloud.key` di tipo testo): sostituiscono i duplicati lasciati dal `sync-status`. La cancellazione di un tavolo elimina tutti i suoi conti, nuovi e del legacy, e il documento che porta la chiave del tavolo anche con un altro `placeId`. Nel ripristino, `floodCloud.savedAt` è il `savedAt` di ogni conto; per un conto del legacy, `savedTimestamp` o l'istante dell'`_id`.

**Campi posseduti** (`ROOMS_OWNED_FIELDS`): le chiavi di stato del conto (`CHECKOUT_KEYS`, in `store-table-states.allowlists.ts`), `companyId`, `placeId` (che il backend scrive come `ObjectId`) e `floodCloud` (il contenitore dei campi del nuovo backend, che il legacy non conosce). Il repository delle scritture rifiuta ogni altro campo. Il legacy non legge né riscrive `floodCloud`. In TV2 nessuno di questi campi si scrive; da TV3 li scrive il `PUT` del server di punto vendita.

**Cancellazione.** Solo **per punto vendita**: `deleteMany` con filtro `{ placeId: { $in: [ObjectId, testo esadecimale] } }` costruito da una sola funzione che rifiuta ogni valore che non sia un `ObjectId`; il filtro non può essere vuoto né privo di `placeId`, a differenza del legacy (che svuotava il gruppo). Un test strutturale vieta ogni altra scrittura nel modulo. I conti orfani di un punto vendita **eliminato definitivamente** non si possono più pulire dal backoffice (decisione aperta, TV5).

**Indici (passo TV3, eccezione decisa dall'utente il 2026-12-04, decisione 7).** Il legacy non crea indici su questa collection (oltre a `_id` non ne ha in produzione) e la regola del progetto è di non crearne sulle collection del legacy: per questa collection si fa un'**eccezione approvata**, e gli indici **non sono dichiarati nel registro** ma creati **a runtime** (alla prima scrittura di un gruppo in ogni processo, per una guardia) e **all'onboarding** del gruppo, in modo idempotente:

| Indice | Opzioni | Uso |
|---|---|---|
| `{ 'floodCloud.key': 1 }`, nome `floodCloud.key_1` | **univoco e parziale** (`partialFilterExpression: { 'floodCloud.key': { $type: 'string' } }`) | un solo conto per `<placeId>\|<tableId>` tra quelli scritti dal nuovo backend; rende la scrittura di un tavolo una sostituzione |
| `{ placeId: 1, 'table.originalTable.id': 1 }`, nome `placeId_1_table.originalTable.id_1` | non univoco | supporto a ripristino, tetto, cancellazione e pulizia di un punto vendita e di un tavolo |

L'indice univoco è **parziale**: i documenti del legacy non hanno `floodCloud` e, scritti senza indice univoco dal `sync-status`, possono avere duplicati; un indice univoco pieno farebbe fallire il legacy a metà. Prima di ogni scrittura la guardia **verifica con `listIndexes`** che l'indice con quel nome esista davvero con la chiave, `unique` e il filtro parziale giusti (un indice con lo stesso nome ma diverso, lasciato da altri, non rende una scrittura una sostituzione): senza, il `PUT` risponde `503` e **non salva nulla**. Un errore di creazione si riprova non prima di 10 minuti. Il secondo indice accelera filtri e pulizia (che prima scandivano la collection).

**Dati misurati in produzione (2026-12-04, sola lettura).** 2.030 conti in 362 gruppi e 438 punti vendita; al più 129 conti per punto vendita (p99 36). Dimensione BSON media 45 KB, p99 677 KB, p99,9 1,95 MB, massima 5,1 MB, dovuta alle righe `products`, che portano l'anagrafica completa del prodotto (fino a 1.334 righe). **`companyId` è testo in 197 conti** (gli altri `ObjectId`). `table.originalTable.id` e `roomId` sono testo di 25–32 caratteri `[a-z0-9]`; i sottotavoli hanno il suffisso `-<n>`. **43 tavoli compaiono più di una volta** (duplicati lasciati dal `sync-status` non atomico). Il **57% dei conti è fermo da più di 30 giorni**, il 14% da più di un anno: l'elenco mostra `updatedAt` per segnalarli, non c'è cancellazione automatica. Nessun indice oltre `_id`.

**Seconda misura in produzione (2026-12-04, sola lettura, sul conto già ridotto).** 2.117 conti. Il testo conservato più lungo è di 71 caratteri e la lista più lunga ha 1.334 righe: i limiti di 1.000 caratteri e 2.000 elementi **non rifiutano nessun conto**. La riduzione abbassa la dimensione massima da 5,1 MB a **1,15 MB** (p99 da 608 KB a 173 KB). Nei blocchi conservati interi sono emersi `metadata.document` (in un conto, una vendita intera con azienda, banche, contatto completo e catalogo), `transactions[].cardPan` (mai valorizzato) e `payments[].metadata.mac` (MAC del terminale di pagamento, 3 conti): da qui la decisione 22, che li scarta (nessun numero di carta nei conti). Il tetto di 200 conti per punto vendita sta sopra il massimo misurato (129).

## table_payments e table_bill_ledgers — pagamenti dei tavoli degli integratori (database del gruppo, collection nuove, passo PG4)
`ownership: 'new'`, senza validatore (D-32). Scritte **solo** da `backend/src/modules/table-payments/`, mai dal legacy né dalla cassa. Specifica: `doc/Tasks.md` §9-quattuorvicies.3-septies; implementazione: `doc/Technical-Guide.md` §21.11. **Nessun dato di chi paga**: solo importi, righe, riferimenti dell'integratore e del provider, stati e date. Restano per sempre come dati contabili (eliminati con il gruppo dal cestino).

**`table_payments`** — un documento per pagamento (trattenuta, incasso confermato ed esito).
| Campo | Tipo | Note |
|---|---|---|
| `_id` | ObjectId | id del pagamento (è anche quello che vede l'integratore e la chiave di `tablePaymentRefs`) |
| `ledgerId` | string | il registro del conto: `<placeId>\|<tableId>\|<billId>` |
| `placeId` | ObjectId | |
| `tableId`, `billId` | string | tavolo e `timestampId` del conto: **non escono mai** verso l'integratore |
| `billRef` | string | riferimento opaco del conto come l'ha letto l'integratore (22 caratteri) |
| `integratorId` | ObjectId | |
| `integratorName` | string | nome ripulito dell'integratore al momento della trattenuta (per la cassa) |
| `reference` | string | riferimento dell'integratore, 1–64 caratteri `[A-Za-z0-9._:-]`; univoco per integratore e punto vendita |
| `idempotencyKey` | string | l'`Idempotency-Key` della trattenuta; non esce mai |
| `status` | string | `held`, `confirmed`, `applied`, `rejected`, `released`, `expired` |
| `amountCents`, `tipCents` | int | importo (mancia esclusa) e mancia in centesimi |
| `lines` | array | `{ lineId, timestampId, name, quantity, amountCents }`: la riga come l'ha letta l'integratore (`lineId` opaco), come la conosce la cassa (`timestampId`), quanto se ne paga e quanto costa; **fissati** nella trattenuta; `[]` per un pagamento per importo |
| `holdExpiresAt` | Date | scadenza della trattenuta (5 minuti dopo la creazione) |
| `method` | `electronic` \| `voucher` \| `null` | come è stato incassato |
| `providerReference` | string \| `null` | riferimento dell'incasso presso il provider (1–128 caratteri stampabili) |
| `confirmedAt` | Date \| `null` | |
| `outcome` | `{ status: 'applied' \| 'rejected', reason, at }` \| `null` | l'esito della cassa; **lo scrive il passo PG5** (nessuna route di PG4 lo fa) |
| `createdAt`, `updatedAt` | Date | `updatedAt` ordina l'elenco dell'integratore |

Indici **creati a runtime** (`modules/table-payments/table-payments.indexes.ts`; mai nel registro, e la trattenuta si fa solo se i due univoci ci sono): `integratorId_1_placeId_1_reference_1` **univoco**; `integratorId_1_providerReference_1` **univoco parziale** (`providerReference` di tipo testo: i pagamenti non confermati non sono indicizzati); `ledgerId_1_status_1` (i pagamenti che contano di un conto); `integratorId_1_placeId_1_updatedAt_1__id_1` (letture dell'integratore per ultima modifica); `integratorId_1_placeId_1_status_1` (trattenute vive di un integratore in un punto vendita); `held_integratorId_1` (`status` + `integratorId`, **parziale** su `status: 'held'`, per il rilascio alla fine dell'accesso).

**`table_bill_ledgers`** — i registri dei conti: serializzano le scritture sui pagamenti di un conto.
| Campo | Tipo | Note |
|---|---|---|
| `_id` | string | **`<placeId>\|<tableId>\|<billId>`** per un conto, **`integrator\|<integratorId>\|<placeId>`** per il contatore dell'integratore nel punto vendita |
| `v` | int | incrementato con `$inc` dalla transazione di **ogni** operazione sul conto (o sul contatore): due transazioni sullo stesso registro non si sovrappongono |
| `placeId`, `tableId`, `billId` | | solo nel registro di un conto, scritti alla creazione |
| `createdAt`, `updatedAt` | Date | |

Un registro nasce alla prima trattenuta di un conto (`ensureLedger`, `$setOnInsert` con upsert) e non si cancella. Nessun indice oltre `_id`.

## integration_orders — ordini delle integrazioni (database del gruppo, collection legacy condivisa, passo OI)
Collection del **legacy**, `legacy-write` (`INTEGRATION_ORDERS_OWNED_FIELDS`). Sono gli ordini di consegna, asporto e ordinazione al tavolo (self-ordering) che i provider (`flood`, `yellgo`, `leggimenu`…) consegnano al POS: è una **coda di consegna**, non uno storico. Li inserisce il servizio `ms-integration-service` (il nuovo backend **non** riceve ordini dai provider); il POS li legge e imposta `received: true`; il provider può impostare `canceled: true`; a ogni nuovo ordine il servizio **cancella gli ordini già ricevuti più vecchi di circa 3 giorni**. **Ipotesi dichiarata, da verificare in produzione:** il database del gruppo risolto da questo backend coincide con quello usato da `ms-integration-service` (nome `<NODE_ENV>_<groupId>` senza prefisso); finché non è verificato, il passo si considera sulla stessa collection.

**Passo OI.** Il backoffice **legge soltanto** (elenco e dettaglio, `integrationOrders:read`, perimetro del ruolo); il server di punto vendita (chiave di negozio) **legge, crea o sostituisce, prende in carico ed elimina** i propri ordini. Letture **tolleranti**: ogni valore può mancare o avere il tipo sbagliato (mai `500`).

| Campo | Tipo e uso |
|---|---|
| `_id` | `ObjectId`; **solo gli `ObjectId`** si leggono dal backoffice e dall'elenco del negozio |
| `placeId` | `ObjectId`, **o testo esadecimale** in alcuni documenti (confrontato sempre in entrambe le forme); il nuovo backend lo scrive come `ObjectId` dalla chiave **solo alla creazione**, mai su un ordine esistente |
| `provider` | testo grezzo (`flood`, `yellgo`…): si mostrano tutti quelli presenti; predefinito `flood` nelle scritture del negozio |
| `reference`, `deliveryProviderReference` | testo, riferimenti dell'ordine |
| `tableId` | testo; **presente = ordine al tavolo**, assente = consegna o asporto (filtro `type`) |
| `priceListId`, `deliveryDate`, `deliveryType`, `deliveryProvider`, `providedProvider` | listino (testo), data di consegna (`Date` o `null`), dati della consegna (testo o `null`) |
| `customer` | `{ _id (testo), fidelity: { code }, name, telephone, email, address }`, ogni campo testo o `null` (`address` si mostra solo se è testo) |
| `note`, `prepaid`, `discountValue` | nota (al più 2000 caratteri mostrati), booleano, sconto (numero) |
| `products[]` | `{ _id (ObjectId), price (unitario, IVA inclusa, unità di valuta decimali), qt, variants[]: { _id (ObjectId), price, type 'p'\|'m'\|'i', qt } }`; il backoffice ne legge al più 200 righe e 50 varianti per riga |
| `payments[]` | forma **non garantita**: `{ id, date, channel, type, amount, products[]: { qt, name, price }, metadata: { tip, tipAmount } }`; il backoffice legge `amount`, `type`, `channel`, `date`; il negozio le sole chiavi dell'allowlist; al più 20 |
| `insertDate` | `Date` di inserimento: ordine e filtro `from`/`to`; lo scrive il nuovo backend alla creazione |
| `received`, `canceled` | `true` o **assente** (come il legacy); lo stato (`new`, `received`, `canceled`) si **deriva** dai flag, non è salvato |
| `requestRaw` | copia del corpo del provider: **mai letto** (le proiezioni non lo nominano), mai scritto, mai restituito né al backoffice né al negozio |
| `updateDate` | `Date` di ogni scrittura del nuovo backend |
| `floodCloud` | blocco del nuovo backend, che il legacy non conosce: `{ key: '<placeIdHex>\|<storeOrderId>', storeOrderId, receivedAt (Date, solo la prima presa in carico), outcome ('applied'\|'discarded'\|'error'), reason }`. `key` e `storeOrderId` solo sugli ordini creati dal negozio; gli ordini dei provider non hanno `floodCloud.key` |

**Campi posseduti** (`INTEGRATION_ORDERS_OWNED_FIELDS`): `placeId`, `provider`, `reference`, `deliveryProviderReference`, `tableId`, `priceListId`, `deliveryDate`, `deliveryType`, `deliveryProvider`, `providedProvider`, `customer`, `note`, `prepaid`, `discountValue`, `products`, `payments`, `insertDate`, `updateDate`, `received`, `canceled`, `floodCloud`. Il repository delle scritture rifiuta ogni altro campo; `requestRaw` e ciò che il legacy aggiungesse sopravvivono a una sostituzione. Il `PUT` del negozio **sostituisce** i campi posseduti (un facoltativo assente si toglie; `received` e `canceled` si scrivono `true` o si tolgono) con **una sola operazione per tentativo** (`findOneAndUpdate`) il cui filtro contiene **sempre** `placeId`; la cancellazione usa lo stesso filtro, costruito da una sola funzione che rifiuta un valore diverso da un `ObjectId`.

**Dati personali.** `customer` (nome, telefono, e-mail, indirizzo, carta fedeltà) e `note` sono dati personali: il backoffice mostra nell'elenco il solo nome e nel dettaglio il resto; **mai nei log né nel registro attività**. `payments` è ridotto agli importi e ai tipi; mai il corpo del provider.

**Indici (passo OI, come per `rooms`: eccezione alla regola "nessun indice sulle collection del legacy", gli indici non sono dichiarati nel registro ma creati a runtime e all'onboarding, in modo idempotente):**

| Indice | Opzioni | Uso |
|---|---|---|
| `{ 'floodCloud.key': 1 }`, nome `floodCloud.key_1` | **univoco e parziale** (`partialFilterExpression: { 'floodCloud.key': { $type: 'string' } }`) | un solo ordine per `<placeId>\|<id del negozio>` tra quelli creati dal nuovo backend; rende il `PUT` una sostituzione. Parziale perché gli ordini dei provider non hanno la chiave e il servizio di integrazione non deve mai esserne bloccato |
| `{ placeId: 1, insertDate: -1 }`, nome `placeId_1_insertDate_-1` | non univoco | elenco del backoffice e filtri per periodo di un punto vendita |
| `{ placeId: 1, _id: 1 }`, nome `placeId_1__id_1` | non univoco | elenco del negozio (ordine per `_id`, cursore) |

Le scritture che creano procedono **solo** se la guardia (una volta per gruppo e per processo, dopo 10 minuti si ritenta un guasto) ha creato gli indici e **verificato con `listIndexes`** che l'indice univoco esista con nome, chiave, `unique` e filtro parziale giusti; altrimenti `503` e nessun ordine salvato. Gli stessi indici si creano all'onboarding del gruppo.

**Ordini delle API pubbliche (passo OP3).** Stessa collection e stessa forma del legacy (`provider: 'flood'`, importi decimali, `variants[].qt` = quantità della riga × quantità del modificatore), più questi campi di `floodCloud`:

| Campo | Contenuto |
|---|---|
| `origin` | `'public'`: distingue questi ordini da tutti gli altri |
| `apiKeyId`, `publicKey` | chiave API che lo ha creato; `<apiKeyId>\|<placeId>\|<reference>`, unico. Mai restituiti |
| `type` | `delivery`, `pickup`, `table` |
| `status`, `statusHistory` | stato; ultimi 20 passaggi `{ status, at, by ('integrator'\|'store'), reason? }` |
| `version`, `eventSeq` | numero di scritture, da 1; ultimo evento dell'ordine in `store_events` |
| `lines`, `shippingCents`, `discountCents`, `totalCents`, `currency` | l'ordine in centesimi, con note di riga e modificatori per unità |
| `seats`, `address`, `eta`, `reason`, `canceledBy`, `priceMismatch` | coperti, indirizzo strutturato, stima del negozio, motivo, autore dell'annullo, prezzo diverso dal listino |
| `receivedAt` | prima presa in carico del negozio |

**`received: true` non si scrive mai su un ordine `origin: 'public'`**: il servizio legacy elimina i documenti con quel flag. Fa fede `receivedAt`.

| Indice | Opzioni | Uso |
|---|---|---|
| `{ 'floodCloud.publicKey': 1 }` | **univoco e parziale** (`$type: 'string'`) | un solo ordine per chiave, punto vendita e `reference`; senza, la creazione risponde `503` |
| `{ 'floodCloud.apiKeyId': 1, updateDate: 1, _id: 1 }` | parziale (`$type: 'objectId'`) | elenco dell'integratore |

## table_reservation — prenotazioni dei tavoli (database del gruppo, collection legacy condivisa, passi PT e PT2)
Collection del **legacy**, `legacy-write` (`TABLE_RESERVATION_OWNED_FIELDS`). Le **prenotazioni dei tavoli** di un punto vendita: la fonte operativa è il server di punto vendita, il cloud ne tiene la copia. Le scrivono il POS (legacy `updateOne`/`deleteMany`, e dal passo PT2 il server di punto vendita con la chiave di negozio) e i provider di prenotazione (Flood online, Plateform, Cooperto) tramite il servizio integrazioni del legacy, **fuori dall'ambito di questo backend** (decisione dell'utente del 2026-12-09: né ricezione né modifica). Il nuovo backend **legge** (passo PT, backoffice) e **scrive** (passo PT2, negozio) solo i campi posseduti. Un documento per prenotazione, **senza `companyId`**: il perimetro del CA si ricava dai punti vendita delle sue aziende (copie `common.places`). Letture **tolleranti**: ogni campo può mancare o avere un tipo sbagliato (`null`, `0` o `[]`, mai un errore); gli importi non ci sono.

| Campo | Tipo | Uso |
|---|---|---|
| `_id` | `ObjectId` | id; **solo gli `ObjectId`** si leggono (un `_id` testuale è ignorato da elenco, riepilogo e dettaglio) |
| `placeId` | `ObjectId` **o testo esadecimale** | punto vendita; perimetro e filtri, sempre confrontato in entrambe le forme; scritto come `ObjectId` dalla chiave di negozio |
| `timestampId` | testo | id generato dal POS: con `placeId` è l'**identità** (PT2); assente finché il POS non sincronizza una prenotazione online |
| `dateFrom` | data UTC | inizio; filtro `from`/`to` e ordine; indice |
| `duration` | numero (**millisecondi**) | durata (`durationMinutes` in lettura) |
| `seats` | intero | coperti; ordine e somma del riepilogo (un valore non numerico vale `0`) |
| `status` | testo | uno degli 11 stati (`confirmed`, `unconfirmed`, `rejected`, `arrived`, `notArrived`, `deleted`, `ended`, `waitingCard`, `tableReady`, `onQueue`, `waitingList`); i provider possono scrivere anche `refused` (letto come `rejected` dal backoffice, grezzo dal negozio) |
| `provider` | testo | l'origine: `manually` (POS), `flood`, `plateform`, `cooperto`, anche `google`, `pienissimo`; **etichetta di sola lettura**; il backend lo scrive solo alla creazione (`manually`) e non lo cambia mai |
| `reference` | testo | id esterno del provider; il backend lo scrive solo creando una prenotazione delle API pubbliche (OP4) |
| `tables[]` | lista | `{ tableId, roomName?, tableName? }`: `tableId` è `places.rooms[].tables[].id` (per Plateform può non corrispondere); al più 50 letti; il backend scrive solo `tableId` |
| `contact` | oggetto di forma libera | il backend possiede **solo** `name`, `surname`, `aggregatedName`, `telephone`, `email` (foglia per foglia); il resto dell'oggetto, scritto dal POS o da altri, **sopravvive** e non si legge mai |
| `customerId` | `ObjectId` o `null` | contatto in anagrafica (usato anche dal passo K1 per rifiutare l'eliminazione di un contatto) |
| `notes` | testo | note (al più 2.000 caratteri letti) |
| `preferences[]` | lista di forma libera | PT: solo i testi (al più 50); PT2: solo gli oggetti piatti con valori testo o booleani; il backend scrive `{ name, active }` |
| `received` | booleano | consegnata al POS; il backend scrive sempre `true`; nessuna logica di consegna |
| `insertDate`, `updateDate` | data | tecnici (`createdAt`, `updatedAt`): `insertDate` solo alla creazione, `updateDate` a ogni scrittura |
| `floodCloud` | oggetto | contenitore dei campi del nuovo backend (il legacy non lo conosce): `v` (versione del formato, oggi `1`), `key` (`<placeId>\|<timestampId>`, testo, **solo** dei documenti scritti da questo backend), `storeKeyId` (`ObjectId` della chiave di negozio che ha scritto) |

**Campi posseduti** (`TABLE_RESERVATION_OWNED_FIELDS`): `placeId`, `timestampId`, `dateFrom`, `duration`, `seats`, `status`, `provider` (solo alla creazione), `tables`, le cinque foglie di `contact`, `customerId`, `notes`, `preferences`, `received`, `insertDate`, `updateDate` e `floodCloud`. Il repository rifiuta ogni altro campo. Una prenotazione si modifica **campo per campo** (mai sostituita per intero): ciò che non si possiede, come `reference` e le altre chiavi di `contact`, sopravvive.

**Scrittura (PT2).** `PUT` per `timestampId`, in una transazione del gruppo: il documento con `floodCloud.key`, altrimenti il più vecchio documento del legacy senza chiave con lo stesso `placeId` e `timestampId` (**adottato**: riceve la chiave) con gli altri eliminati come duplicati, altrimenti un documento nuovo (upsert sul filtro `{ placeId, floodCloud.key }`). Un campo facoltativo assente nel corpo si **toglie**. Mai documenti di altri punti vendita.

**Cancellazione (PT2).** Solo **per punto vendita e `timestampId`**: `deleteMany` con `placeId` (`ObjectId` o testo) e `{ $or: [ timestampId, floodCloud.key ] }`, costruito da una sola funzione che rifiuta un `placeId` non `ObjectId` e un `timestampId` vuoto. Il backoffice non cancella nulla. **Nessun tetto** al numero di prenotazioni di un punto vendita e **nessuna regola dei 3 giorni** (nel legacy il servizio integrazioni cancellava le prenotazioni consegnate più vecchie di 3 giorni a ogni inserimento online, quindi lo storico del cloud poteva essere parziale).

**Indici (eccezione approvata dall'utente il 2026-12-09, come per `rooms`).** Il legacy non ne crea alcuno su questa collection; gli indici **non sono dichiarati nel registro** ma creati **a runtime** (una guardia, una volta per gruppo e per processo; la lettura dell'elenco la avvia senza attenderla, la scrittura del negozio la attende) e **all'onboarding** del gruppo, in modo idempotente:

| Indice | Opzioni | Uso |
|---|---|---|
| `{ placeId: 1, dateFrom: -1 }`, nome `placeId_1_dateFrom_-1` | non univoco | elenco, riepilogo e filtri per punto vendita e giorno |
| `{ 'floodCloud.key': 1 }`, nome `floodCloud.key_1` | **univoco e parziale** (`partialFilterExpression: { 'floodCloud.key': { $type: 'string' } }`) | una sola prenotazione per `<placeId>\|<timestampId>` tra quelle scritte dal nuovo backend; rende il `PUT` una sostituzione |
| `{ placeId: 1, timestampId: 1 }`, nome `placeId_1_timestampId_1` | non univoco (il legacy può avere più documenti con lo stesso `timestampId`) | ricerca e cancellazione per `timestampId` |

L'indice univoco è **parziale** perché i documenti del legacy non hanno `floodCloud` e, scritti senza indice univoco, possono avere duplicati: un indice pieno farebbe fallire il legacy a metà. Prima di ogni scrittura la guardia **verifica con `listIndexes`** che l'indice con quel nome esista con chiave, `unique` e filtro parziale giusti: senza, il `PUT` risponde `503` e **non salva nulla** (un errore reale si riprova non prima di 10 minuti). Un indice già presente o in costruzione è un `info` nel log; ogni altro errore è un `error` con il gruppo e il tipo di errore, mai il testo del server.

**Prenotazioni delle API pubbliche (passo OP4).** Stessa forma del legacy (`provider: 'flood'`, `duration` in millisecondi, `tables: []`, `customerId: null`, `preferences` come `{ name, active: true }`), `reference` dell'integratore (campo posseduto, scritto **solo** a questa creazione) e questi campi di `floodCloud`:

| Campo | Contenuto |
|---|---|
| `origin` | `'public'` |
| `apiKeyId`, `publicKey` | chiave API creatrice; `<apiKeyId>\|<placeId>\|<reference>`, unico. Mai restituiti |
| `version` | da 1; cresce solo con le scritture dell'**integratore**: è ciò che il negozio rimanda |
| `revision` | da 1; cresce a **ogni** scrittura: è la base dell'`ETag` |
| `eventSeq` | ultimo evento della prenotazione in `store_events` |
| `canceledBy` | `integrator` o `store`, solo se `status` è `deleted` |
| `receivedAt` | primo salvataggio del negozio |
| `key`, `storeKeyId`, `v` | come sopra, dal primo salvataggio del negozio |

**`received: true` non si scrive mai su una prenotazione `origin: 'public'`**: il servizio legacy elimina dopo circa 3 giorni i documenti con quel flag, prenotazioni future comprese. Il negozio non la elimina mai: la porta a `deleted`.

| Indice | Opzioni | Uso |
|---|---|---|
| `{ 'floodCloud.publicKey': 1 }` | **univoco e parziale** (`$type: 'string'`) | una sola prenotazione per chiave, punto vendita e `reference`; senza, la creazione risponde `503` |
| `{ 'floodCloud.apiKeyId': 1, updateDate: 1, _id: 1 }` | parziale (`$type: 'objectId'`) | elenco dell'integratore |

## warehouse — movimenti di magazzino (database del gruppo, collection legacy condivisa, passo VS1)
Collection `legacy-write` (`WAREHOUSE_OWNED_FIELDS`, che dal passo MG1 contiene anche `floodCloud`): il servizio `stock` (`modules/stock/`) **inserisce** documenti interi nella forma che legge il backoffice legacy e che il legacy può stornare; non modifica né cancella mai un movimento (lo storno è un nuovo movimento). L'unico campo di un movimento esistente che il nuovo backend scrive è `floodCloud` (annullamento di un movimento manuale, passo MG1). Anche i contatti la leggono (`supplierId`) per rifiutare l'eliminazione definitiva di un fornitore.

| Campo | Valore scritto |
|---|---|
| `type` | `'D'` (scarico) o `'L'` (carico); un movimento per tipo e per deposito |
| `rule` | copia intera della causale del gruppo (`warehouseRules`): per `D` `type 'D'`, `cashD: true`, `quantity '-'`; per `L` `type 'L'`, `cashL: true`, `quantity '+'` |
| `date`, `insertDate`, `updateDate` | `Date` (la data è quella del target; per uno storno, l'istante dello storno) |
| `companyId`, `placeId`, `storageId` | `ObjectId`; il deposito è l'ultimo di `places.storages[]` con `cash: true`, risolto dal server |
| `saleId` | `ObjectId` se l'origine è una vendita, altrimenti `null` |
| `documentId` | `ObjectId`, solo se l'origine è un documento |
| `supplierId`, `documentDate`, `documentNumber` | `null` |
| `documentType`, `note` | `''` |
| `records[]` | `product` (istantanea ridotta a ciò che il legacy legge da un movimento salvato: `_id` e `type` per lo storno, `code`, `name` e `measureLoad` per il dettaglio; mai il prodotto intero), `barcode: null`, `listId: null`, `code` (del prodotto), `name: null`, `quantity` (valore assoluto, **unità di carico**), `price` (`lastAveragePrice.total.weightedAveragePrice` o 0), `discount1..3: 0`, `discountedPrice`, `value` (con segno, unità di carico) |
| `origin` | `{ kind: 'sale' \| 'document' \| 'manual', id: ObjectId, seq: Int32 }`: non letto né riscritto dal legacy. I movimenti del legacy non lo hanno |
| `userId` | `ObjectId` dell'operatore, o `null` |
| `storeKeyId` | `ObjectId` della chiave di negozio che ha richiesto il movimento (solo se c'è) |

- **Indice** (creato a runtime e all'onboarding, mai nel registro): univoco e parziale `origin.kind_1_origin.id_1_origin.seq_1` su `{ origin.kind, origin.id, origin.seq }` con `partialFilterExpression: { 'origin.kind': { $exists: true } }`. Rende idempotente la riconciliazione (un `seq` per origine) e non tocca i movimenti del legacy.
- **Stato di un'origine** = somma dei `records[].value` dei suoi movimenti, per `(placeId, storageId, product._id)`.
- **Giacenza.** `products.quantity.__<placeId>.__<storageId>.value` è scritto **solo** dal servizio `stock`, con `$inc` (mai `$set`), nella stessa transazione dell'inserimento del movimento; è in unità di carico e può essere negativo. Il catalogo dei prodotti non lo scrive mai (solo `min`, `max`, `location`); `lastAveragePrice` non è toccato dallo `stock`.

### warehouse — movimenti manuali e annullamento (passo MG1)
Il modulo `warehouse` (`modules/warehouse/`) legge **tutti** i movimenti, di qualsiasi origine, e scrive i movimenti **manuali** (carico `L` e scarico `D`) solo attraverso il servizio `stock` con origine `{ kind: 'manual', id }`. Rispetto ai movimenti di vendite e documenti, un movimento manuale ha in più:

| Campo | Valore scritto |
|---|---|
| `supplierId` | il fornitore del corpo (obbligatorio se la causale ha `counterpart: 'suppliers'`), altrimenti `null` |
| `documentType`, `documentDate`, `documentNumber`, `note` | dal corpo (`''`/`null` se mancano) |
| `records[]` | oltre ai campi della tabella sopra: `barcode` (quello letto), `listId` (listino fornitore), `code` (codice del fornitore o del prodotto), `name` (nome del fornitore), `price`, `tax`, `discount1..3` e `discountedPrice` (sconti a cascata calcolati dal server); `value` e `quantity` includono il `qtLoad` del barcode |
| `floodCloud` | `{ v: 1, customerId? }` (il cliente di uno scarico, che il legacy non ha dove scrivere) |

- **Annullamento** (`POST .../cancellation`): scrive un nuovo movimento di storno con **una copia della causale del movimento annullato**, `type` e segno `quantity` invertiti (così il legacy lo legge col segno giusto; non dipende dalle causali di cassa), `origin` uguale a quello annullato con `seq` successivo e `floodCloud: { v: 1, cancels: <id del movimento annullato> }`. Sul movimento annullato si scrive `floodCloud.canceled: { at, userId, reversalId }` (la prima scrittura della transazione, condizionata all'assenza di `canceled`: è il punto su cui due annullamenti concorrenti vanno in conflitto). Un movimento non si modifica né si cancella altrimenti.
- **Indici** (creati a runtime dal `WarehouseIndexGuard`, una volta per gruppo e processo, mai nel registro; non univoci, eccezione alla regola "nessun indice sulle collection del legacy" come per vendite e documenti), tutti nell'ordine della lista `(filtro, date -1, _id -1)`: `date_-1__id_-1` (lista senza filtri, `type`, `ruleId`, periodo), `companyId_1_…` (perimetro di CA e filtro `companyId`), `placeId_1_…` (perimetro di PA e filtro `placeId`), `storageId_1_…` (filtro `storageId`), `supplierId_1_…` (filtro `supplierId`), `origin.kind_1_…` (filtro `origin`; i movimenti del legacy non hanno `origin`, per `legacy` si legge nell'ordine della data) `records.product._id_1_…` (filtro `productId`) e `floodCloud.inventory.id_1_…` (filtro `inventoryId`; **parziale**: solo i movimenti scritti dalla conferma di un inventario, che hanno il campo). Un test ne verifica il piano con `explain`: nessun filtro fa una scansione della collection.

### warehouse — operazioni e costi (passi MG2 e MG3)
- **Operazioni** (rettifica, trasferimento, produzione): i movimenti hanno `type` `LC`/`DC`, `LT`/`DT` o `LP`/`DP`, la **stessa** `origin { kind: 'manual', id, seq }` (un `seq` per movimento, univoco) e `floodCloud.operation { id, kind }` con `kind` `adjustment`, `transfer` o `production` (`id` = `origin.id`). La causale è copiata nel movimento in forma del legacy (`Default C`, `Default T`, `Default P`). Nella rettifica il record porta `correctionValue` (quantità contata); nei record scritti da MG1 in poi c'è `qtLoad`. Lo storno di un'operazione ha `floodCloud: { v: 1, cancels, operation }` per ogni movimento.
- **`products.lastAveragePrice`**: `{ lastSupplierId, total {year, lastPrice, totalN, totalCost, averagePrice, totalQuantity, totalCostQt, weightedAveragePrice}, suppliers { "<supplierId>": stessi campi } }`, **ricalcolato** (non incrementato) dal solo carico manuale con fornitore, dai carichi dell'anno solare dell'ultimo, nella stessa transazione del carico o dell'annullamento. Vuoto di carichi = forma a zero di un prodotto nuovo (`year: null`).
- **`products.suppliers[]`**: il carico aggiunge il fornitore se manca (`favorite` se il primo) oppure aggiorna `code`, `name` e `price`/`discount1..3` del listino usato in `companyLists[]`; l'annullamento non lo ripristina.

### warehouse — letture di giacenza e righe (passo MG4)
Nessun campo, indice o collection nuovo: `modules/warehouse/warehouse-reports.repository.ts` **legge** `products` (giacenza in `quantity.__<punto vendita>.__<deposito>.{value,min,max}`, costi in `lastAveragePrice.total`, `measureConversionRatio`, `availability.warehouse`, cestino) e `warehouse` (`records.value`, `date`, `type`, `records.product._id`; per i movimenti legacy `barcode.qtLoad`) senza scriverli. La giacenza a una data è la somma dei `records.value` con `date` <= data; i movimenti legacy usano `qtLoad` del barcode, quelli nuovi il proprio `qtLoad`. Le letture usano gli indici di `warehouse` (sotto, verificati con `explain`).

### warehouse — indici (revisione del `db_expert`)
Gli indici che il magazzino crea sulla collection condivisa `warehouse` (non univoci, a parte quello delle origini del passo VS1 che non è toccato) sono in **un solo** elenco (`WAREHOUSE_INDEXES` in `modules/warehouse/warehouse.indexes.ts`), creati con una sola `createIndexes` dietro una sola guardia, mai attesa da una richiesta. Tutti con `date: -1, _id: -1` dopo le chiavi indicate, salvo dove scritto: `date`; `companyId`; `placeId`; `placeId, storageId` (il deposito è la coppia: nessun indice sul solo `storageId`; serve anche ai blocchi dell'azzeramento); `supplierId` e `origin.kind`, **parziali** su `$exists: true` (nomi `…_partial`); `records.product._id`; `records.product._id, date: -1` **parziale su `type: 'L'`** (`…_loads`, ricalcolo dei costi: solo i carichi); `floodCloud.inventory.id`, parziale (movimenti di una conferma); e, **dal 2026-12-10**, senza `date` e `_id` in coda, **`saleId_1_partial`** (`{ saleId: 1 }`, parziale `{ saleId: { $gt: ObjectId('000000000000000000000000') } }`: solo i movimenti il cui `saleId` è un id, non i `null` che il legacy scrive sugli altri) e **`documentId_1_partial`** (`{ documentId: 1 }`, parziale `{ documentId: { $exists: true } }`), per i movimenti che il legacy ha scritto per una vendita o per un documento (`legacyState`, `hasDocumentMovements` del modulo `stock`); la guardia è chiesta anche, fuori dalla transazione, da modifica, reso, annullo ed eliminazione di una vendita esistente, da sostituzione ed eliminazione di un documento e dal carico di un ordine. Perché esiste ciascuno: `doc/Technical-Guide.md` §11.81, con la procedura per crearli in anticipo sui gruppi grandi. Eliminati alla creazione dei nuovi: `storageId_1_date_-1__id_-1`, `supplierId_1_date_-1__id_-1` e `origin.kind_1_date_-1__id_-1` (non parziali), `floodCloud.inventory.id_1__id_1`, `placeId_1_storageId_1__id_1`, `storageId_1__id_1`.

## warehouse_inventories, warehouse_inventory_counts — sessioni di inventario e conteggi (database del gruppo, collection nuove, passo MG5)
Ours alone (registro `ownership: 'new'`), indici creati a run time (`modules/warehouse/warehouse-inventory.indexes.ts`).
- **`warehouse_inventories`**: `_id`, `placeId`, `storageId`, `companyId`, `name`, `categoryIds[]` (ObjectId), `blind`, `note`, `createdBy`, `createdByRole`, `createdAt`, `updatedAt`, `v: 1`, `state` (`open|confirming|confirmed|canceled|failed`), `active: true` mentre la sessione è `open`, `confirming` o `failed` (il deposito è occupato finché non si conferma o non si annulla) (tolto alla fine), `confirmation` (`null`, poi `{ uncounted, requestedBy, requestedByRole, requestedAt, date, phase, cursor, blocks, movements, differences, skipped, finishedAt, failures, error }`; `error` è `{ code }` solo in uno stato `failed`), `lease` (`{ owner, until }` o `null`), `canceledAt`, `canceledBy`. Indice: univoco parziale `{ placeId: 1, storageId: 1 }` (`placeId_1_storageId_1_active`, `active: true`; il vecchio `storageId_1_active` si elimina, dopo la creazione del nuovo, al primo uso del gruppo), più `countsRevision` (contatore delle revisioni dei conteggi, parte dell'`ETag`) e, in `confirmation`, il numero di differenze salvato e, alla fine, `perimeter`, `counted`, `increaseValue` e `decreaseValue` (eccedenze e mancanze al costo congelato sui conteggi; assenti nelle sessioni confermate prima).
- **`warehouse_inventory_counts`**: `{ inventoryId, productId, countedQuantity, countedAt, countedBy, appliedAt?, appliedBlock?, expectedQuantity?, difference?, unitCost? }`, un documento per prodotto contato. Alla conferma, nella stessa scrittura che imposta `appliedAt`/`appliedBlock`, il lavoro congela sul conteggio la giacenza del deposito contro cui è stata calcolata la differenza (`expectedQuantity`, `null` se non era un numero), la differenza applicata (`difference`, `contato − atteso`, 6 decimali, `null` se la giacenza non era un numero) e il costo medio ponderato di quel momento (`unitCost`, `0` senza costo): l'inventario confermato resta un documento storico stabile. I conteggi di sessioni confermate prima di questa modifica non hanno i tre campi (letti come `null`). I prodotti non contati azzerati con `uncounted: 'zero'` non hanno un documento per riga (la loro traccia sono i movimenti collegati alla sessione). Indice: univoco `{ inventoryId: 1, productId: 1 }`.
- **`warehouse`** (movimenti): i movimenti scritti da una conferma portano `floodCloud.inventory { id, block }` (oltre a `floodCloud.operation`); li serve l'indice parziale `floodCloud.inventory.id_1_date_-1__id_-1` (insieme degli indici di `warehouse` in fondo a questa sezione). In `confirmation` una sessione confermata salva anche `perimeter` (prodotti del perimetro, `null` se il conteggio ha superato il tempo massimo) e `counted` (conteggi), così il dettaglio non li ricontava; `confirmation.cursor` nella fase `counts` è l'ultimo prodotto applicato.

## warehouse_storage_resets — azzeramenti di un deposito (database del gruppo, collection nuova, passo MG6)
Un documento per lavoro: `_id`, `placeId`, `storageId`, `companyId`, `storageName`, `requestedBy`, `requestedByRole`, `createdAt`, `v: 1`, `active: true` finché il lavoro non finisce, `state` (`queued|running|completed|failed`), `phase` (`queued|movements|stock|done`), `cutoff`, `movementsTotal`, `movementsDeleted`, `productsTotal`, `productsProcessed`, `stockCursor`, `startedAt`, `finishedAt`, `updatedAt`, `error` (`null` o `{ code }`), `lease` (`{ owner, until }` o `null`). Indici: univoco parziale `{ placeId: 1, storageId: 1 }` (`placeId_1_storageId_1_active`, `active: true`: un lavoro attivo per deposito di un punto vendita), `{ placeId: 1, storageId: 1, state: 1, finishedAt: -1 }` (ultimo azzeramento completato). I blocchi dell'azzeramento leggono `warehouse` dall'indice `(placeId, storageId, date, _id)` (nessun indice proprio sulla collection); i vecchi indici sul solo `storageId` si eliminano dopo la creazione dei nuovi. `phase` resta in un lavoro `failed`.

**Puntatori dei lavori in background** (database common, collection `settings`): una riga `{ key: 'GROUP_JOB:<tipo>:<gruppo>:<lavoro>', value: { kind, groupId, jobId }, updatedAt }` per ogni lavoro da eseguire (azzeramento di un deposito, conferma di un inventario), tolta quando il lavoro finisce. Non è una impostazione: l'esecutore (`shared/jobs/group-jobs.ts`) la legge a intervalli.

## document_counters — contatori della numerazione dei documenti (database del gruppo, collection nuova, passo VS3)
Collection **nuova** (`ownership: 'new'`, il legacy non la conosce), scritta solo dal repository del servizio `document-numbering` (`modules/document-numbering/`) con un `findOneAndUpdate` a pipeline in upsert dentro la transazione del documento (e, per la prenotazione di un numero scelto a mano, un `updateOne` a pipeline in upsert che non muove `last`). Un documento per azienda, serie, sezionale e anno fiscale.

| Campo | Tipo | Note |
|---|---|---|
| `companyId` | ObjectId | l'azienda del documento (letta dalla copia nel common, mai dal client) |
| `series` | string | `invoice`, `credit-note`, `delivery`, `estimate`, `proforma`, `customer-order`, `order` (il nome coincide con il `type` del documento) oppure `_sendProgressive` (progressivo di invio, uno per azienda e anno su tutti i tipi e i sezionali) |
| `prefixSuffix` | string | nome del sezionale, `''` senza sezionale (sempre `''` per `_sendProgressive`) |
| `year` | integer | anno solare della data del documento nel fuso del punto vendita (`Europe/Rome` se manca o non è valido) |
| `last` | integer | ultimo numero dato: `max(last, massimo in documents, base) + 1` a ogni riserva |
| `claims` | integer | solo dopo una prenotazione di un numero scelto a mano (passo DOC3b): cresce di 1 a ogni prenotazione, che scrive il contatore senza muovere `last` (un contatore creato da una prenotazione nasce con `last: 0`); serve solo a far andare in conflitto due transazioni della stessa serie |
| `insertDate`, `updateDate` | Date | |

- **Indice** (creato a runtime e all'onboarding, mai nel registro: i database dei gruppi non dichiarano indici): univoco `companyId_1_series_1_prefixSuffix_1_year_1` su `{ companyId, series, prefixSuffix, year }`.
- **Documenti del legacy** (`documents`, sola lettura): il servizio legge `companyId`, `type` (uno dei valori di `series` tranne `_sendProgressive`), `prefixSuffix` (`''`, assente o `null` valgono "senza sezionale"), `number`, `date` e `fattura_elettronica.progressivo_invio`. Il nuovo backend crea su `documents` due indici **non univoci** (eccezione decisa dall'utente: finora la collection non aveva indici dal nuovo backend): `companyId_1_type_1_prefixSuffix_1_date_-1` e `companyId_1_date_-1`.
- **Copie nel common** lette (`readNumberingSetup`): dell'azienda `invoicesPS` (`prefix`, `suffix` o `null`: dove sta il sezionale nella stampa), `invoicesPSValues[] { name, cash }` (al più uno con `cash: true`: il sezionale della cassa) e `settings.global.lastInvoiceNumber` (ultimo numero emesso fuori da Flood); del punto vendita `companyId`, `invoicePS` e `timezone`.

## crm_tags, crm_customer_tags, crm_segments, crm_locks — tag, assegnazioni, segmenti e blocchi del CRM (database del gruppo, collection nuove, passo ST13c)
Quattro collection **nuove** (`ownership: 'new'`, il legacy non le conosce), scritte solo dal modulo `crm` del backend; `stats-service` **legge** soltanto `crm_customer_tags` (e mai la scrive: lo vieta un test). Gli indici si creano a runtime (`modules/crm/crm.indexes.ts`, `CrmIndexGuard`: una volta per gruppo e processo, alla prima scrittura o lettura che li richiede; mai dichiarati nel registro); finché gli univoci non sono verificati nessuna riga si scrive (`503` per le definizioni e i tag manuali, nessuna scrittura dei conquistati con `earnedTruncated: true`). Nessun validatore `$jsonSchema` (D-32).

### crm_tags — i tag del gruppo
| Campo | Tipo | Note |
|---|---|---|
| `_id` | ObjectId | |
| `name`, `nameLower` | string | nome 1–40 (NFC); `nameLower` è il nome in minuscolo, su cui sta l'unicità |
| `color` | string | una chiave della tavolozza (otto), mai un codice colore |
| `description` | string \| null | fino a 200 caratteri |
| `kind` | `manual` \| `automatic` | fissato alla creazione |
| `rule` | oggetto | solo se `automatic`: `{ mode: 'dynamic' \| 'earned', placeIds: [string], filter, usesContactData }`; `mode` fissata alla creazione; `placeIds` vuoto = tutti i punti vendita non nel cestino |
| `template` | string \| null | il codice del tag suggerito da cui è nato (la libreria è idempotente per codice) |
| `revision` | integer | sale a ogni modifica (concorrenza ottimistica e `ETag`) |
| `ruleRevision` | integer | sale **solo** quando cambia la regola; è la revisione che il servizio rimanda e che la scrittura dei conquistati ricontrolla |
| `createdAt`, `createdBy`, `updatedAt`, `updatedBy` | Date, ObjectId | |

Indice univoco `nameLower_1`. Tetti per gruppo: **200 tag, 50 automatici, 4 insiemi di punti vendita distinti** tra le regole, **10 prodotti distinti** citati, 100 punti vendita per regola; le definizioni di tag e segmenti mandate al servizio stanno in **48 000 byte**. I tetti si controllano dentro una transazione che tocca il documento di blocco `tags`.

### crm_customer_tags — i tag messi ai clienti
| Campo | Tipo | Note |
|---|---|---|
| `customerId` | ObjectId | il contatto (collection `contacts`) |
| `tagId` | ObjectId | il tag di `crm_tags` |
| `origin` | `manual` \| `earned` | `manual` messo a mano, `earned` scritto dalla lettura che per prima trova vera una regola `earned`; mai altri valori |
| `assignedAt` | Date | |
| `assignedBy` | ObjectId | solo per `manual`: l'utente; assente per `earned` (identità di sistema) |

Una riga per (cliente, tag): indice **univoco** `customerId_1_tagId_1` (i due scrittori, a mano e conquistato, si incontrano su di esso; la chiave duplicata di un `upsert` è un successo) e indice `tagId_1` (lettura del servizio e cancellazione di un tag). I tag **dinamici** non hanno mai righe. Tetto: **50 tag manuali per cliente** (i conquistati non contano). Le righe di un contatto si cancellano quando il contatto diventa `profilingOptOut: true` (e non tornano togliendolo), quando è eliminato per sempre e quando il tag è eliminato; un contatto nel cestino le tiene, nascoste (il servizio emette solo le righe di clienti eleggibili: contatto esistente, non nel cestino, non eliminato e senza opposizione). Un `DELETE` fallito dopo 3 tentativi lascia righe invisibili. Un contatto importato non porta mai il campo.

### crm_segments — i segmenti salvati del gruppo
| Campo | Tipo | Note |
|---|---|---|
| `_id` | ObjectId | |
| `name`, `nameLower` | string | nome 1–40 |
| `description` | string \| null | fino a 200 caratteri |
| `filter` | oggetto | stessa forma di una regola: `{ match, groups: [{ match, conditions }] }` (un livello di gruppi, ≤ 5 gruppi, ≤ 20 condizioni); può usare `margin`, `rfmSegment` e `tag` |
| `usesContactData`, `usesMargin` | booleani | ricavati a ogni salvataggio dal catalogo, mai dal client |
| `template` | string \| null | il codice del segmento suggerito |
| `revision` | integer | |
| `createdAt`, `createdBy`, `updatedAt`, `updatedBy` | Date, ObjectId | |

Indice univoco `nameLower_1`; **tetto 100 segmenti** per gruppo (controllato in transazione sul blocco `segments`). Un segmento non è mai scritto sul cliente: si valuta a ogni lettura sul perimetro di chi legge.

### crm_locks — documenti di blocco
`{ _id, n }`: un documento per tipo di definizione (`_id: 'tags'` e `'segments'`, per controllare i tetti senza corse) e uno per ogni cliente taggato a mano (`_id` è l'ObjectId del cliente, per tenere il tetto di 50 tag manuali). Ogni transazione che deve rispettare un tetto tocca prima il proprio documento (`$inc` di `n`): due transazioni sullo stesso documento confliggono e la seconda riparte. Nessun indice oltre `_id`; i documenti per cliente restano dopo l'eliminazione del contatto (solo un id e un contatore).

## settings — impostazioni della piattaforma (database common)
Un documento per chiave, collection nuova (la scrive solo il PSA tramite il backoffice): `{ key, value, updatedAt, updatedBy }`, indice univoco su `key`.
- `PRICE_LIST`: il listino delle attivazioni (vedi `doc/API.md`).
- `SECURITY_POLICY`: la politica di sicurezza, `value` = `{ nonBrowserRequests?: 'report' | 'block', sustainedLimits?: 'report' | 'enforce', mcpTokens?: 'enabled' | 'disabled', partnerApi?: 'enabled' | 'disabled' }`. **Ogni campo è presente solo dopo che il PSA lo ha salvato**: un campo assente (o con un valore non valido, ignorato) vale il predefinito del server, cioè `report` per `nonBrowserRequests` e, per `sustainedLimits`, `RATE_LIMIT_API_SUSTAINED_MODE` (`report` se la variabile manca), `enabled` per `partnerApi` (passo PG1a, interruttore generale di `/partner/v1`: spento, ogni richiesta è `503` e nessun token si emette; non è toccato da `SECURITY_POLICY_FORCE_REPORT`; non cancella nulla) e `disabled` per `mcpTokens` (passi ST11–ST13, etichetta «Accesso MCP»: i token personali e i collegamenti OAuth del server MCP non si creano e non si usano finché il PSA non li accende; non è toccato da `SECURITY_POLICY_FORCE_REPORT`); un valore salvato prevale sempre sulla variabile. Un documento assente vale tutti i predefiniti. Con `SECURITY_POLICY_FORCE_REPORT=on` il valore salvato di `nonBrowserRequests` e `sustainedLimits` non ha effetto (la politica in vigore è `report`, fonte `forced`). Mai altri campi (le soglie restano nelle variabili d'ambiente). Le istanze del server tengono una copia in memoria di 30 secondi.

- `INTEGRATIONS`: le integrazioni della piattaforma, `value` = `{ aruba?: ArubaAccount }`: l'account Aruba **della piattaforma Flood** (hub `aruba`), stessa forma di quello dei dealer. Il documento si crea al primo salvataggio (l'indice univoco su `key` decide tra due salvataggi contemporanei); togliere l'account fa `$unset` di `value.aruba` e il documento resta. Scritto solo dal PSA, con un `$set` di `value.aruba` guardato dal valore letto.

### Account Aruba della fatturazione elettronica (passo EI1)
Stessa forma in `dealers.<dealer>.integrations.aruba` e in `settings` `INTEGRATIONS` → `value.aruba`:

| Campo | Tipo | Note |
|---|---|---|
| `enabled` | boolean | l'account può inviare |
| `username` | string | ASCII stampabile senza spazi (`[\x21-\x7e]`), 1–100; **univoco tra tutti gli account** (dealer e piattaforma), controllato dal servizio di scrittura (`409`), nessun indice (stesso schema di `vatNumber` delle aziende: la gara tra due salvataggi contemporanei dello stesso username non è coperta) |
| `password` | `StoredCredential` | la password cifrata, vedi sotto; mai in chiaro, mai nelle risposte |
| `maxPerHour` | integer | 1–1000, tetto di invii all'ora dell'account (oggi 55) |
| `maxPerYear` | integer \| null | 1–100 000 000, `null` = nessun tetto annuale (oggi 10 000, Tier 0) |
| `updatedAt`, `updatedBy` | Date, ObjectId | |

**Credenziale cifrata (`StoredCredential`, formato v2)**: cifratura ibrida con la sola chiave **pubblica** del destinatario: `{ v: 2, kid, epk, iv, tag, data }`, tutti i campi binari in base64url.

- **Destinatario**: chiave pubblica **X25519** (`CREDENTIALS_PUBLIC_KEY`, PEM SPKI); `kid` = `CREDENTIALS_PUBLIC_KEY_ID` (`^[a-z0-9-]{1,32}$`), con cui il lettore sceglie la chiave privata.
- **Per ogni cifratura**: coppia X25519 effimera nuova; `epk` = chiave pubblica effimera **grezza di 32 byte** (il membro `x` del suo JWK, in base64url); `shared = X25519(privata effimera, pubblica del destinatario)`.
- **Chiave AES**: `HKDF-SHA-256(ikm = shared, salt = epk(32 byte) || destinatario grezzo(32 byte), info = "flood-cloud:credential:v2:" + contesto, lunghezza 32 byte)`.
- **Cifratura**: AES-256-GCM, `iv` 12 byte casuali, `tag` 16 byte, **AAD** = il contesto in UTF-8; `data` = il testo cifrato. Il contesto lega il testo al suo posto (e alla chiave derivata), così non si può spostare su un altro account: dealer `einvoicing:aruba:dealer:<dealerId in esadecimale minuscolo>:password`, piattaforma `einvoicing:aruba:platform:password`.
- Il backend **cifra soltanto** e non ha modo di decifrare (ha la sola chiave pubblica); la chiave privata è un Secret del solo servizio di invio (`einvoicing-worker/`). Nessun validatore del database (D-32), nessuna collection nuova. Nessun dato è mai stato salvato con un formato precedente.

**Contratto del worker** (chi legge `integrations.aruba` dei dealer e `value.aruba` di `settings`, chiave `INTEGRATIONS`):

- non scrive **mai** dentro `integrations.aruba` né `value.aruba`: contatori, token e stato vanno in una sua collection;
- rifiuta ogni `v` che non conosce (oggi solo `2`) e sceglie la chiave privata dal `kid`;
- ricostruisce l'AAD (e l'`info` HKDF) dal **posto** in cui il documento vive (`_id` del dealer in esadecimale minuscolo, oppure piattaforma), mai da un campo salvato;
- chiama `setAuthTag` **prima** di `final()` e tratta ogni errore di autenticazione come credenziale non utilizzabile;
- rilegge l'account prima di ogni accesso ad Aruba: disabilitato o rimosso ⇒ si ferma e scarta il token in cache;
- fa rispettare `maxPerHour` e `maxPerYear`;
- non registra mai in log la password in chiaro, il token Aruba né il testo cifrato;
- si collega con un utente MongoDB in **sola lettura** su `dealers` e `settings`.

## einvoicingWorkerLeases — lease del microservizio di invio (database common, collection nuova, passo EI2)
Un solo documento che garantisce un'unica istanza attiva di `einvoicing-worker/` (scritto **solo** dal worker; il backend non la usa). `_id` = `einvoicing-worker`. Nessun indice oltre a `_id`, nessun validatore `$jsonSchema` (D-32).

| Campo | Tipo | Note |
|---|---|---|
| `_id` | string | sempre `einvoicing-worker` |
| `holder` | string | `WORKER_INSTANCE_ID` dell'istanza titolare (su GKE il nome del pod) |
| `epoch` | integer | parte da 1; incrementato a ogni presa che cambia titolare o avviene dopo la scadenza (token di fencing per le scritture dei passi successivi) |
| `acquiredAt` | Date | istante della presa corrente (invariato dai rinnovi) |
| `renewedAt` | Date | ultimo rinnovo |
| `expiresAt` | Date | il lease è libero per chiunque da questo istante; l'arresto ordinato lo porta a «adesso» |

Presa atomica con `findOneAndUpdate` (filtro `expiresAt <= adesso` oppure stesso titolare, `upsert`); se un altro titolare è valido l'upsert fallisce con chiave duplicata. Rinnovo e rilascio aggiornano solo con titolare **e** `epoch` acquisiti. Scadenza giudicata con l'orologio del worker.

## Coda di invio delle fatture elettroniche — campi aggiunti dal worker (database queue, collection `documents` del legacy, passo EI5)
La forma del record resta quella del legacy; il worker (`einvoicing-worker/`) **aggiunge soltanto** campi e non ne rimuove né ne cambia di esistenti oltre a quelli che il legacy già scriveva (`sent`, `hubId`, `error`, `sendStatus`). `sent` e `hubId` si scrivono una volta sola (filtro `hubId` assente) e senza il vincolo dell'`epoch`.

| Campo | Note |
|---|---|
| `worker.state` | `claimed` (preso in carico o in attesa di un nuovo tentativo), `uploading` (il file può essere già al provider: prima di ricaricare si interroga il provider), `uploaded` (accettato, si interroga lo stato), `done` (finito con errore, il record resta), `failed` (non inviabile: validazione o rifiuto del provider), `review` (da controllare a mano, non più interrogato; anche un record che poteva essere già inviato e di cui non si può costruire il riferimento, `lastCode NO_REF`) |
| `worker.epoch` | `epoch` del lease del worker che ha in carico il record: ogni scrittura lo richiede uguale (fencing) |
| `worker.leaseUntil` | fine della presa in carico; un record è di nuovo prendibile da quell'istante |
| `worker.attempts` | numero di prese in carico |
| `worker.nextAttemptAt` | non si riprova prima di questo istante |
| `worker.uploadedAt`, `worker.nextStatusAt`, `worker.statusChecks`, `worker.notFoundChecks` | caricamento, prossima richiesta di stato, risposte ricevute, risposte «file sconosciuto» (per i record del legacy `uploadedAt` è la data dell'`_id`) |
| `worker.lastCode` | ultimo codice utile (esito del provider, stato, `VALIDATION`, `MAYBE_SENT`, `ERROR`) |
| `worker.historyPending`, `worker.historyKey`, `worker.historyConflict` | la voce dello storico non è ancora scritta (e con quale chiave) / la chiave era già nello storico (collisione, mai rielaborata) |
| `worker.sdiErrors` | `[{ code, description }]`, al più 20, dai dettagli dello scarto SdI |
| `worker.validation` | `[{ code, path, severity, message }]`, al più 50, della validazione che ha bloccato l'invio |

- `error` è nella forma già letta da «Documenti in errore» (`errorCode`, `errorDescription`): nuovi codici `VALIDATION` (con `issues: [{ code, path, message }]`, al più 50), `SDI_REJECTED`, `PROCESSING_ERROR`, `REFUSED`; per un rifiuto del provider `errorCode` è il codice del provider. Rimuovere `error` da un record `failed` lo rimette in coda (nuovo tentativo manuale).
- `sendStatus` (anche sul documento del gruppo, `<prefisso><env>_<groupId>.documents`, unico campo scritto dal worker): `validationError` (nuovo, non inviata), `processingError`, `takingCharge`, `sent`, `rejected` (scarto SdI), `refused` (rifiuto del committente, ora distinto), `delivered`, `notDelivered`, `deliveryImpossible`, `accepted`, `effectiveDate`.

- **Indici sulla coda** (creati dal worker, idempotenti, solo con almeno un hub abilitato; il legacy non li usa e non è toccato): `einvoicingWorker_upload` su `{ company.fattura_elettronica.hub: 1, _id: 1 }`, `einvoicingWorker_uploadDue` su `{ company.fattura_elettronica.hub: 1, hubId: 1, error: 1, _id: 1 }`, `einvoicingWorker_status` su `{ worker.state: 1, worker.nextStatusAt: 1 }` e `einvoicingWorker_adopt` su `{ company.fattura_elettronica.hub: 1, worker.state: 1, _id: 1 }` parziale su `hubId` presente. Sono **tutti non univoci** (la collection è condivisa con il legacy: un indice del worker non deve mai rifiutare una sua scrittura); servono a non rileggere i record conclusi a ogni presa in carico (`doc/Technical-Guide.md`, «Tempi massimi, indici e log»).
- Lo stato del dealer che possiede un hub `<provider>__<dealerId>` è quello del suo utente D in `users` (stesso `_id`): il worker legge soltanto `status` e `trash`.

## einvoicingWorkerLimits — limitatori del microservizio di invio (database common, collection nuova, passo EI5)
Scritta **solo** dal worker. `_id` = chiave: `ip:<provider>:<upload|status>`, `account:<hub>:<upload|status>`, `seller:<hub>:<company.code>`. Nessun validatore (D-32).

| Campo | Note |
|---|---|
| `epoch` | `epoch` del lease di chi ha scritto: si sostituisce il documento solo con `epoch <=` il proprio |
| `nextAt` | primo istante di un nuovo uso (intervallo minimo più jitter) |
| `until` | fine di un cooldown o di un backoff |
| `step` | tentativi con `retry` dell'account dall'ultimo successo (indice nei gradini di backoff) |
| `recent` | usi dell'ultima ora (solo con tetto orario) |
| `year`, `yearCount` | anno solare (Europe/Rome) e usi nell'anno (solo con tetto annuale) |
| `expireAt` | scadenza (indice TTL, `expireAfterSeconds: 0`); assente se c'è un conteggio annuale |

## einvoicingSentInvoices — storico delle fatture inviate (database common, collection nuova, passo EI5)
Scritta **solo** dal worker, per il controllo del duplicato 00404. `{ key, queueId, hub, providerId, sentAt, released, releasedAt? }`: `key` = chiave di `duplicateKeyOf` (cedente, numero, anno, classe nota di credito), `providerId` = `hubId` del record. Indice univoco **parziale** `key_1_unreleased` su `{ key }` con `partialFilterExpression: { released: false }` (creato dal worker, idempotente). `released: true` quando lo SdI scarta la fattura (`rejected`, `processingError`) o il committente la rifiuta (`refused`). Le fatture inviate dal legacy prima del passaggio non ci sono.

## einvoicingShadowReports — rapporti della fase ombra (database common, collection nuova, passo EI7)
Scritta **solo** dal worker in modalità `shadow`: l'esito dell'analisi di un record della coda **senza invio**. Un documento per `{ queueId, codeVersion }`. Nessun validatore (D-32). Mai l'XML né dati di cedente o committente.

| Campo | Tipo | Note |
|---|---|---|
| `queueId` | ObjectId | `_id` del record della coda |
| `hub` | string | hub del record (`company.fattura_elettronica.hub`) |
| `groupId` | string \| null | gruppo del record (24 caratteri esadecimali) |
| `documentType` | string \| null | `TD01`… (`null` se il record non è leggibile) |
| `number`, `date` | string \| null | numero (con sezione) e data (`YYYY-MM-DD`) come appaiono nella fattura; `null` se il record non è mappabile |
| `outcome` | string | `ok` \| `warnings` \| `blocked` \| `mappingFailed` |
| `issues` | array | `{ code, path, severity }` (al più 50): codice, percorso XSD, `error` \| `warning`; **mai il messaggio né un valore** |
| `xmlBytes`, `xmlSha256` | number, string \| null | dimensione e SHA-256 del file che sarebbe partito (`null` se non costruito) |
| `codeVersion` | string | `version` di `package.json` più `+<BUILD_SHA>` se impostato |
| `analysedAt` | Date | momento dell'analisi |

Indici (creati dal worker, idempotenti): `shadow_queue_version` **univoco** su `{ queueId: 1, codeVersion: 1 }` (rende idempotente l'analisi: scrittura con `$setOnInsert`) e `shadow_ttl` su `{ analysedAt: 1 }` con `expireAfterSeconds: 2592000` (30 giorni).

## pos_clousures, pos_shift, pos_workshift — chiusure, turni di cassa e turni di lavoro (database del gruppo, passo DOC10a)

Collection del legacy (il nome `pos_clousures` ha il refuso del legacy e si mantiene), scritte dal punto vendita e **lette** dal backoffice. Il nuovo backend le scrive solo per il server di negozio (chiave di negozio, `doc/Store-API.md` §4.14), nella forma del legacy, sui campi di sua proprietà; nessun campo del legacy viene mai cambiato dal backoffice. Registro: `legacy-write` con `ownedFields`.

| Collection | Data del periodo | Campi del legacy |
|---|---|---|
| `pos_clousures` (chiusura fiscale) | `date` | `userId`, `groupId`, `companyId`, `placeId`, `settings` (la cassa), `amount` (= `receiptsTotal` = `dailyAmount` della stampante), `refoundedReceiptsTotal`, `canceledReceiptsNumber`, `canceledReceiptsTotal`, `receiptsNumber`, `receiptsTotal`, `taxDetails[]`, `refoundedTaxDetails[]`, `canceledTaxDetails[]` (`{ value, natura, tax, taxable }`) |
| `pos_shift` (turno di cassa) | `start` | `end`, `closed`, `userId`, `groupId`, `companyId`, `placeId`, `settings`, `startCashFound`, `cashFound`, `endCashFound`, `cashDetails` (`{ '500': n, …, '0.01': n }`, chiavi con il punto), `details[]` (`{ date, description, type: entry\|exit\|other, value, print }`) |
| `pos_workshift` (turno di lavoro) | `start` | `end`, `companyId`, `placeId`, `name` |

Il legacy scriveva anche `companyData` e `placeData` (copie dell'anagrafica) e, per un turno aperto, `end` a `1970-01-01`: il nuovo backend non li scrive e non li legge mai. L'`_id` dei documenti del legacy è un `ObjectId`; i documenti con un `_id` di un altro tipo si ignorano nelle letture.

**Campo aggiunto `floodCloud`** (solo sui documenti scritti da questo backend): `{ v: 1, key, fingerprint, storeKeyId, createdAt, updatedAt? }`. `key` = `<placeId>|<chiave della richiesta>` (`timestampId` della chiusura, `{shiftId}` o `{workshiftId}`); `fingerprint` = SHA-256 del corpo ricevuto (senza `id`), per riconoscere la ripetizione identica. Il legacy non ha idempotenza (inserisce sempre). Più `updateDate` a ogni sostituzione di un turno aperto.

**Indici** (creati a run time dal primo accesso al gruppo, non dichiarati nel registro): su ciascuna collection l'indice **univoco parziale** `floodCloud.key_1` (solo dove la chiave è un testo) e uno non univoco sulla data (`date_-1` o `start_-1`) per le liste. Senza l'indice univoco il server di negozio non scrive (`503`).

## Domande aperte
1. `groups.dealerId`: nel legacy riferisce l'`_id` dell'utente `D` (D-09, anagrafica nella collection `dealers`, con lo stesso `_id`). Aperto: se un dealer possa avere più utenti.
2. Migrazione di `companies` e `places`: risolta con le copie nel common (D-01, D-20), scritte dal legacy e riallineate da `sync:copies`; la dismissione delle copie nei database dei gruppi è la fase 3 (`doc/Tasks.md` 5.7).
3. Univocità: `username` globale (D-15). `vatNumber` delle aziende (`companies.code`): controllata dal servizio di scrittura tra le aziende non cestinate del gruppo (`409`), indice non univoco; i 6 doppioni esistenti restano (decisione del 2026-11-13, area 6).

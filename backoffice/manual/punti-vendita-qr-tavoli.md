---
id: punti-vendita-qr-tavoli
title: QR dei tavoli
order: 25
parent: punti-vendita
entries: [place-table-qr]
---

Il **QR del tavolo** è il codice che il cliente inquadra con il telefono per vedere il conto del suo tavolo e pagare con **Flood Pay**. La sezione **QR dei tavoli** si trova nelle impostazioni del punto vendita, alla voce **Impostazioni ristorazione**, e compare solo se il gruppo ha il modulo **Sale e tavoli** e il tuo profilo può leggere i punti vendita.

## QR fisso o QR variabile
<!-- entries: place-table-qr -->

Un punto vendita usa **una sola** delle due modalità, scelta nelle impostazioni di **Flood Pay** del punto vendita (scheda **Integrazioni**):

- **QR fisso**: ogni tavolo ha il suo QR, sempre uguale. Lo stampi da questa sezione e lo attacchi al tavolo. Dopo la chiusura del tavolo il QR resta valido per il tavolo successivo.
- **QR variabile**: la cassa genera un QR nuovo per ogni conto. Un QR di un tavolo chiuso non vale per il tavolo riaperto. Non c'è nulla da stampare: la sezione ti spiega solo che la cassa se ne occupa.

Se Flood Pay o il pagamento con QR code sono **spenti**, la sezione lo dice e rimanda alle impostazioni di Flood Pay.

> [!NOTE]
> Con il QR variabile, subito dopo l'apertura di un conto il QR può non funzionare per qualche secondo: il cliente deve **riprovare tra qualche secondo**.

## Attivare i QR fissi

La prima volta, in modalità fissa, la sezione mostra **Attiva i QR fissi**. Il pulsante crea la chiave da cui nascono tutti i QR del punto vendita: lo vedono solo l'amministratore di piattaforma, il rivenditore e l'amministratore del gruppo. Gli altri profili vedono che i QR non sono ancora attivi.

## Stampare e scaricare i QR fissi

L'elenco mostra, per ogni tavolo, l'anteprima del QR, il nome del tavolo e la sala. Puoi **filtrare per sala** e scorrere le pagine.

- **Scarica SVG**: salva il QR di un tavolo come immagine vettoriale, con il nome `sala_tavolo.svg`.
- **Stampa**: apre la stampa con i QR dei tavoli della pagina mostrata, con il nome del tavolo sotto ogni QR. Per stampare una sola sala scegli prima la sala; per stampare più tavoli di una volta aumenta il numero di righe per pagina.

## Rigenerare il QR di un tavolo

Se un QR stampato è rovinato o è finito in mani sbagliate, usa **Rigenera QR del tavolo** (solo per chi può gestirli). Una finestra ti avvisa che **il QR già stampato smette di funzionare subito**: stampa e sostituisci quello del tavolo. Gli altri tavoli non cambiano. Il registro attività annota l'operazione.

## Ruotare la chiave quando un dispositivo si perde

**Ruota la chiave** è solo per l'amministratore di piattaforma e per l'amministratore del gruppo (non per i rivenditori). Serve solo se la chiave può essere stata compromessa, per esempio quando si perde un dispositivo di cassa. Prima una finestra spiega le conseguenze, poi ti chiede **la tua password**. Dopo la rotazione:

- tutti i **QR fissi stampati** smettono di funzionare e vanno **ristampati**;
- i **QR variabili dei conti aperti** smettono di funzionare finché la cassa non li rigenera.

Se la cassa non è stata avvisata, la sezione lo segnala: riavviala o falle rileggere i QR. Quando un punto vendita passa dalla modalità variabile a quella fissa, la sezione ti consiglia la rotazione, perché la cassa conosceva già il segreto da cui nascono anche i QR fissi. Se revochi la chiave di negozio di un dispositivo perso, ruota anche questa chiave.

La chiave non si vede mai: né il segreto né il suo identificativo compaiono nel backoffice.

## Quando il cliente paga

Il cliente inquadra il QR, vede il conto e paga con Flood Pay: il pagamento viene registrato sul tavolo e la **cassa** lo gestisce come gli altri pagamenti. Il backoffice non ha una pagina dedicata ai pagamenti al tavolo: qui si preparano i QR e si decide chi può leggere i conti (vedi [integrazioni di piattaforma](manual:impostazioni-integrazioni-piattaforma)).

## Cosa registra il registro attività

Il **Registro attività** annota, tra gli eventi di sicurezza, la creazione e la rotazione della chiave, la rigenerazione del QR di un tavolo e ogni lettura della chiave da parte della cassa.

---
id: strumenti-integratori
title: Integratori di piattaforma
order: 80
parent: strumenti
entries: [integrators, integrators-new, dealers]
---

Un **integratore di piattaforma** è un terzo, come **Flood Pay** o **Qodeup**, che per conto dei gruppi che lo autorizzano può **leggere il conto di un tavolo** a partire dal codice del suo QR e **registrare un pagamento** (totale o parziale). I pagamenti registrati arrivano al server del punto vendita come gli ordini e le prenotazioni.

La pagina **Integratori** (menu **Strumenti** › **Integratori**) è solo per l'**amministratore di piattaforma**. Qui registri l'integratore, aggiungi le sue chiavi pubbliche e lo sospendi o lo revochi. **Quali gruppi lo usano, e per cosa, lo decide ogni gruppo** nella sezione [Integrazioni di piattaforma](manual:impostazioni-integrazioni-piattaforma): un integratore non vede nessun gruppo finché il gruppo non gli dà il consenso.

> [!NOTE]
> Flood Pay è di Flood, ma è un integratore come gli altri: passa dalle stesse regole e dalla stessa sicurezza, senza privilegi.

## La password viene chiesta di nuovo

Le operazioni che **danno o tolgono accesso** a un integratore chiedono di nuovo **la tua password**: creare un integratore, cambiarne i permessi massimi o gli indirizzi consentiti, aggiungere una chiave, sospenderlo, riattivarlo o revocarlo. Così una sessione lasciata aperta non basta per aprire l'accesso a un terzo. La password non viene mai salvata. Se è sbagliata vedi il messaggio sotto il campo e puoi riprovare.

Revocare **una sola chiave** toglie accesso, quindi non chiede la password ma solo una conferma.

## Leggere l'elenco degli integratori
<!-- entries: integrators -->

L'elenco mostra, per ogni integratore, il **Nome** (apre la scheda), la **Ragione sociale**, i **Permessi massimi**, le **Chiavi attive**, lo **Stato** (*Attivo*, *Sospeso* o *Revocato*) e la data di creazione.

Per restringere l'elenco scrivi nella casella di ricerca (cerca nel nome e nella ragione sociale) o scegli uno **Stato**. Per ordinare clicca sull'intestazione di **Nome** o **Creato il**. Filtri, ordine e pagina restano nell'indirizzo della pagina.

## Registrare un integratore
<!-- entries: integrators-new -->

1. Premi **Nuovo integratore**.
2. Scrivi il **Nome** (unico, senza distinguere maiuscole e minuscole) e la **Ragione sociale**.
3. Scrivi il **Contatto per la sicurezza**: l'indirizzo e-mail da avvisare in caso di problemi.
4. Scrivi la **Versione dei termini accettati** (per esempio *2026-12*): il sistema registra la data di oggi come data di accettazione.
5. Scegli i **Permessi massimi**: sono il massimo che un gruppo potrà concedere all'integratore.
6. Se vuoi, scrivi gli **Indirizzi consentiti** (uno per riga) e i **Limiti propri**.
7. Scrivi la tua password e premi **Salva**.

I permessi:

| Permesso | Che cosa consente all'integratore |
|---|---|
| **Lettura conti dei tavoli** | Legge il conto aperto di un tavolo a partire dal codice del suo QR. |
| **Lettura pagamenti al tavolo** | Legge i pagamenti già registrati su un tavolo. |
| **Pagamenti al tavolo** | Registra un pagamento, totale o parziale, consegnato al server del punto vendita. |

**Indirizzi consentiti**: se li imposti, l'integratore può chiamare le API solo da quegli indirizzi (IPv4 o IPv6, anche con il prefisso, per esempio `203.0.113.0/24`; al massimo 20). Per Flood Pay è obbligatorio impostarli. **Limiti propri**: richieste al minuto e al giorno; se li lasci vuoti valgono i limiti predefiniti del server, se ne imposti uno devi impostare anche l'altro.

Dopo il salvataggio si apre la scheda del nuovo integratore: **nasce attivo ma senza chiavi** e non può fare nulla finché non ne aggiungi una.

## La scheda dell'integratore

La scheda mostra i dati, i termini accettati, i permessi massimi, gli indirizzi e i limiti, lo stato e le chiavi pubbliche. Con **Modifica** cambi i dati: la password è richiesta solo se cambiano i **Permessi massimi** o gli **Indirizzi consentiti**, anche solo per restringerli.

Un integratore **revocato** non si può più modificare.

## Le chiavi pubbliche

L'integratore si autentica firmando le richieste con una **chiave privata che solo lui conosce**. Tu registri soltanto la **chiave pubblica**, in formato **JWK** sulla curva **P-256**.

Per aggiungere una chiave:

1. Nella scheda premi **Aggiungi una chiave**.
2. Incolla la chiave pubblica nel campo **Chiave pubblica (JWK)**.
3. Scegli la data in **Scade il**: al massimo tra **due anni**.
4. Scrivi la tua password e premi **Aggiungi la chiave**.

> [!WARNING]
> Non incollare mai una chiave **privata** (quella con il campo «d»). Se lo fai il backoffice lo riconosce, **non la invia** e ti avvisa: chiedi all'integratore la sola chiave pubblica e, se la chiave privata non doveva uscire dai suoi sistemi, consideralo compromessa.

Ogni chiave ha un **Identificativo** scelto dal sistema, l'**Impronta**, la data in cui è stata aggiunta e quella di scadenza, e uno **Stato**: *Attiva*, *Scaduta* o *Revocata*.

- Un integratore può avere **al massimo due chiavi attive** (non revocate e non scadute): due servono a sostituire una chiave senza interruzioni. Con due chiavi attive il pulsante è spento: revoca prima una chiave.
- Se incolli una chiave già registrata e attiva, vedi l'avviso *Questa chiave è già registrata e attiva per l'integratore*.
- Per **revocare una chiave** apri le **Azioni** della sua riga e premi **Revoca**: smette subito di funzionare e i token emessi con essa vengono cancellati. Non si può annullare.

## Sospendere, riattivare o revocare un integratore

Dalla scheda:

- **Sospendi**: le richieste dell'integratore sono rifiutate subito e i suoi token cancellati. Si può **riattivare** con **Riattiva**, ma l'integratore dovrà chiedere un token nuovo.
- **Revoca per sempre**: è **definitiva**. L'integratore perde ogni accesso e non si può né modificare né riattivare; per usarlo di nuovo va registrato un integratore nuovo. La finestra di conferma lo ricorda prima di chiederti la password.

Ognuna di queste operazioni chiede la tua password. Se lo stato non la permette (per esempio riattivare un integratore revocato) vedi un messaggio e la scheda si aggiorna.

## L'interruttore generale

Per spegnere **di colpo** tutta l'API degli integratori, di tutti i gruppi, c'è l'interruttore nella pagina [Sicurezza](manual:sicurezza). I pagamenti già confermati arrivano comunque ai negozi.

## Il registro attività

Ogni operazione di questa pagina compare nel [registro attività](manual:registro-attivita) tra le segnalazioni di sicurezza (per esempio *Integratore creato*, *Chiave di un integratore aggiunta*, *Integratore sospeso*). Le chiamate dell'integratore compaiono con l'attore **Integratore**. Il registro non contiene mai una chiave, una firma o un token.

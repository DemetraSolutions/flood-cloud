---
id: catalogo-lotti-seriali
title: Lotti, scadenze e matricole
order: 38
parent: catalogo
entries: [group-settings-features, product-tab-tracking]
---

Alcuni prodotti vanno seguiti **uno per uno**: un alimento con la sua **scadenza**, una partita di merce da poter **rintracciare**, un apparecchio con la sua **matricola**. Per questo il magazzino sa tenere traccia di **lotti** e di **matricole**. Questo capitolo spiega come si attiva, come si sceglie quali prodotti seguire e come si gestiscono lotti, etichette e matricole. I movimenti, gli inventari e i report sono in [Lotti e matricole in magazzino](manual:magazzino-lotti-seriali).

## Che cosa sono lotti e matricole

- Un **lotto** è una partita di merce uguale, con un **codice** (quello del fornitore o uno tuo) e, se serve, una **scadenza**. La giacenza di un prodotto è la somma delle quantità dei suoi lotti.
- Una **matricola** (o numero di serie) identifica **un solo pezzo**: ogni pezzo in magazzino ha la sua e la stessa non può esserci due volte.
- Un prodotto è tracciato **per lotto**, **per lotto con scadenza** oppure **per matricola**, mai in più modi insieme. Tutti gli altri prodotti restano come sono.

## Attivare la tracciabilità del gruppo
<!-- entries: group-settings-features -->

La tracciabilità si accende in **Impostazioni del gruppo**, sezione **Funzioni**, con la casella **Tracciabilità di lotti e matricole**. La accendono solo l'amministratore di piattaforma e il dealer. Prima di accenderla controlla che:

- il gruppo abbia il **Magazzino** attivo;
- **tutti i punti vendita** abbiano la chiave di negozio attiva, cioè usino la cassa nuova: i programmi precedenti non conoscono lotti e matricole e li cancellerebbero a ogni salvataggio;
- nel gruppo si usi **solo il backoffice nuovo**.

Quando premi **Salva** compare una finestra che riassume le conseguenze: devi confermare. Dopo l'attivazione:

- le giacenze che ci sono già diventano **senza lotto**: le distribuisci sui lotti con un **inventario** (vedi [Lotti e matricole in magazzino](manual:magazzino-lotti-seriali));
- compare la scheda **Lotti e matricole** nei prodotti e le voci relative nel magazzino.

Se l'attivazione è rifiutata trovi il motivo sotto la casella:

- *Per tracciare lotti e matricole serve il magazzino acceso.* Accendi prima la funzione **Magazzino**.
- *Per accenderla ogni punto vendita deve avere la chiave di negozio attiva.* Sopra la pagina vedi quanti punti vendita non ce l'hanno: attivala in ognuno e riprova.
- *Per disattivarla nessun prodotto deve più essere tracciato.* Rimuovi la tracciabilità da tutti i prodotti (anche da quelli nel cestino) e riprova.
- *Le impostazioni di magazzino sono cambiate mentre salvavi.* Premi di nuovo **Salva**.

## Scegliere come tracciare un prodotto
<!-- entries: product-tab-tracking -->

Nella scheda **Lotti e matricole** del prodotto scegli la **Tracciabilità**:

- **Nessuna**: il prodotto si gestisce come sempre;
- **Per lotto**: ogni carico indica il lotto;
- **Per lotto con scadenza**: come sopra, ma ogni lotto ha anche la scadenza (obbligatoria);
- **Per matricola**: ogni pezzo ha la sua matricola.

Il prodotto deve **muovere il magazzino**: spunta **Movimenta magazzino** nella scheda **Generale**, altrimenti il salvataggio è rifiutato. Salva il prodotto per usare lotti e matricole: la scheda li mostra solo dopo.

Non sempre si può cambiare idea:

- da **Per lotto** a **Per lotto con scadenza** si può solo se **ogni lotto ha già la scadenza**: altrimenti vedi *Alcuni lotti non hanno la scadenza: indicala prima di cambiare.*;
- da **Per lotto**, **Per lotto con scadenza** o **Per matricola** a un altro modo, o a **Nessuna**, si può solo quando il prodotto **non ha più lotti né matricole**: altrimenti vedi *Il prodotto ha ancora lotti o matricole: eliminali o scaricali prima di cambiare.*;
- da **Per lotto con scadenza** a **Per lotto** si può sempre.

## I lotti di un prodotto

Con un prodotto tracciato per lotto la scheda mostra l'elenco dei suoi lotti, quelli che scadono prima in cima. Per ogni lotto vedi il **codice**, la **scadenza** (con l'etichetta **Scaduto** quando è passata), il **fornitore**, il **barcode** e, se puoi leggere il magazzino, la **giacenza in ogni deposito**. In fondo, se c'è, la quantità **senza lotto** (la giacenza che non è assegnata a nessun lotto).

- **Nuovo lotto** apre una finestra con il **Codice** (fino a 50 caratteri, diverso da quello degli altri lotti dello stesso prodotto, senza badare alle maiuscole), la **Scadenza**, il **Fornitore** e il **Barcode**. Un prodotto può avere fino a **100 lotti**: oltre il pulsante si spegne.
- **Modifica** cambia questi dati. Se non cambi nulla non viene salvato niente.
- **Elimina** toglie il lotto e il suo barcode, ma solo se in magazzino **non ne resta nessun pezzo**: *Il lotto ha ancora giacenza: scaricala prima di eliminarlo.*
- Se chi ha cambiato il prodotto prima di te ti ha preceduto vedi *Il prodotto è stato modificato nel frattempo*: premi **Ricarica i dati** e ripeti.

Altri messaggi che puoi incontrare nella finestra del lotto: *Esiste già un lotto con questo codice.* (cambia il codice), *Questo barcode è già usato da un altro prodotto o lotto.* (cambialo o lascialo generare), *La scadenza è obbligatoria per questo prodotto.*

> [!NOTE]
> I lotti non si inseriscono dal salvataggio del prodotto: ogni lotto si salva da solo, subito, con il suo pulsante. Le modifiche degli altri campi del prodotto restano da salvare con **Salva**.

## Barcode ed etichette del lotto

Ogni lotto può avere un **barcode** che la cassa legge per riconoscere il lotto giusto. Puoi **scriverlo tu** (fino a 64 caratteri) oppure far **generare** un codice al sistema con **Genera un barcode** (comincia con `LT`). Se il lotto non ha un barcode, accanto al lotto trovi **Genera barcode**. Per togliere il barcode svuota il campo. Un barcode di lotto non può essere uguale a quello di un altro prodotto o di un altro lotto: in quel caso il sistema ti avvisa.

I barcode dei lotti stanno **nei lotti**: non li vedi nella scheda **Barcode** del prodotto, che resta quella di sempre, e non puoi inserire lì un barcode già usato da un lotto.

Due pulsanti stampano le etichette del lotto (la stampa non modifica niente):

- **Etichetta del lotto** stampa l'etichetta interna, 62 × 30 mm, con il barcode del lotto. Serve che il lotto abbia un barcode;
- **Etichetta GS1-128** stampa il codice standard con il **codice GTIN del prodotto**, la **scadenza** e il **lotto**. Richiede che il prodotto abbia un barcode GTIN valido (EAN-13, EAN-8, UPC-A o GTIN-14) e che il lotto abbia al più 20 caratteri tra quelli ammessi (lettere senza accento, cifre e pochi simboli). Se qualcosa manca la pagina di stampa lo dice e propone l'etichetta interna.

Come per gli altri codici, nella pagina di stampa scegli le copie e premi **Stampa**.

## Le matricole di un prodotto

Con un prodotto tracciato **per matricola** la scheda mostra, in sola lettura, le matricole **in giacenza**: la **matricola**, il **punto vendita e deposito** in cui si trova e **Da** quando. Con il campo **Filtra per matricola** trovi una matricola in mezzo alle altre. Vedi solo i punti vendita che il tuo profilo raggiunge. Le matricole entrano e escono con i carichi, gli scarichi, le vendite e gli inventari: qui non si modificano. Un prodotto può avere al massimo **300 matricole** in giacenza. Per leggerle serve poter leggere il magazzino.

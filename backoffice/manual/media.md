---
id: media
title: Media
order: 38
parent: catalogo
entries: [media, media-write, media-delete, trash-images, trash-restore-images, trash-delete-images]
---

I **Media** sono la libreria delle immagini del gruppo: i file che scegli per i prodotti, le categorie, le marche, i reparti, le aziende, i punti vendita e i cataloghi premi. Si aprono dal menu **Catalogo**, voce **Media**. Ci sono sempre l'immagine e i suoi dati; il file non si modifica mai, si possono cambiare solo nome, titolo, testo alternativo e azienda.

## L'elenco delle immagini
<!-- entries: media -->

L'elenco mostra le immagini come **miniature**, con il nome, la data di caricamento, l'azienda a cui appartengono (oppure *Condivisa nel gruppo*) e, se serve, le etichette **Nel cestino** e **Sola lettura**.

- Per cercare scrivi nella casella **Cerca un'immagine**: la ricerca guarda nel nome, nel titolo e nel nome del file.
- **Ordina per** cambia l'ordine: *Più recenti*, *Meno recenti*, *Nome (A-Z)* o *Nome (Z-A)*.
- Il filtro **Azienda** compare se vedi più di un'azienda e mostra solo le immagini di quell'azienda.
- **Mostra** con **Cestino** elenca le immagini spostate nel cestino che puoi gestire; con **Immagini** torni all'elenco normale.
- Sotto le miniature scegli quante immagini vedere per pagina e passi alla pagina successiva o precedente.

Per aprire un'immagine clicca la miniatura o il nome. Se l'elenco è vuoto leggi *Nessuna immagine*; se la ricerca o i filtri non trovano nulla, *Nessuna immagine trovata*.

### Immagini condivise e immagini di un'azienda
<!-- entries: media -->

Ogni immagine appartiene a **un'azienda** oppure è **condivisa** da tutto il gruppo (come tutte quelle caricate prima di questa funzione). Gli amministratori della piattaforma, i dealer e gli amministratori del gruppo vedono e gestiscono tutte le immagini. Gli amministratori di azienda e di punto vendita vedono le immagini condivise e quelle delle proprie aziende, ma **gestiscono solo quelle delle proprie aziende**: le condivise sono per loro in **Sola lettura**.

## Caricare un'immagine
<!-- entries: media-write -->

1. Premi **Carica immagine**.
2. Nella finestra **Carica un'immagine** scegli il **File**: JPEG, PNG o WebP, fino a 10 MB.
3. Scegli l'**Azienda**. Gli amministratori di azienda e di punto vendita devono sceglierla (se ne hanno una sola è già scelta); per gli altri, senza azienda l'immagine è *Condivisa nel gruppo*.
4. Premi **Carica**. Compare *Immagine caricata.* e la nuova immagine è la prima dell'elenco.

Se il caricamento fallisce leggi il motivo sotto i campi: file troppo grande, formato non supportato, immagine non valida oppure *Troppi caricamenti: riprova tra N secondi.* Lo stesso caricamento è disponibile nella finestra **Scegli un'immagine** che si apre da prodotti, categorie, aziende e punti vendita.

## Modificare un'immagine
<!-- entries: media-write -->

1. Apri l'immagine dall'elenco.
2. Cambia **Nome**, **Titolo** e **Testo alternativo**. Il testo alternativo descrive l'immagine a chi non può vederla; titolo e testo alternativo si possono svuotare, il nome è obbligatorio. Ogni testo ha al massimo 150 caratteri e non può contenere `<`, `>` né virgolette doppie.
3. Gli amministratori della piattaforma, i dealer e gli amministratori del gruppo possono cambiare anche l'**Azienda** a cui appartiene l'immagine, o renderla *Condivisa nel gruppo*.
4. Premi **Salva**: compare *Immagine salvata.*

> [!NOTE]
> Le modifiche valgono per la libreria: le schede che **già usano** l'immagine (prodotti, categorie, aziende…) tengono la copia di quando l'hai scelta e **non vengono aggiornate**.

Se qualcun altro ha modificato l'immagine dopo che l'hai aperta, al salvataggio compare l'avviso con il pulsante **Ricarica l'immagine**: ricaricando perdi le modifiche non salvate. Un'immagine nel cestino o che non gestisci si apre in sola lettura, con la spiegazione sopra i campi.

## Spostare nel cestino e ripristinare
<!-- entries: media-write -->

Dalla pagina dell'immagine premi **Sposta nel cestino**: l'immagine esce dall'elenco e da tutte le scelte, ma le schede che la usano restano come sono. Per riaverla apri l'immagine dal filtro **Cestino** e premi **Ripristina**.

Per spostare più immagini insieme spunta le miniature (la spunta in alto le seleziona tutte) e premi **Sposta nel cestino**. Al termine la finestra **Esito dello spostamento nel cestino** dice quante immagini sono state spostate e, per le altre, il motivo:

| Messaggio | Cosa fare |
|---|---|
| *L'immagine è condivisa da tutto il gruppo: non puoi gestirla* | Chiedi a un amministratore del gruppo. |
| *L'immagine è già nel cestino* | Nessuna: qualcuno l'aveva già spostata. |
| *L'immagine è stata modificata nel frattempo: riprova* | Aggiorna l'elenco e ripeti. |
| *L'immagine non esiste più o non è accessibile* | È già stata eliminata. |

## Eliminare definitivamente un'immagine
<!-- entries: media-delete -->

Solo gli amministratori della piattaforma, i dealer e gli amministratori del gruppo (permesso di eliminare i media) possono eliminare un'immagine per sempre, e solo se è già **nel cestino**.

1. Apri l'immagine dal filtro **Cestino**.
2. Premi **Elimina definitivamente** e conferma.
3. Compare *Immagine eliminata definitivamente.* e torni all'elenco del cestino.

> [!WARNING]
> L'eliminazione è **irreversibile**: il file sparisce dal gruppo e non si potrà più ripristinare.

Se l'immagine è ancora usata compare *L'immagine è ancora usata: non si può eliminare definitivamente.* con l'elenco **Dove è ancora usata**: per ogni scheda vedi il tipo (prodotto, categoria, marca, reparto, azienda, punto vendita o catalogo premi), il nome e, quando esiste la pagina, un collegamento per aprirla. Anche le schede nel cestino contano. Togli l'immagine da quelle schede, poi riprova. Se compare *L'eliminazione non è disponibile in questo momento: riprova tra poco.* il file non è stato eliminato e l'operazione si può ripetere.

Se un'eliminazione è rimasta a metà (per esempio dopo un errore del servizio) l'immagine non si può né ripristinare né modificare: compare *L'eliminazione definitiva è in corso o si è interrotta a metà…* e il pulsante **Ripristina** sparisce. Ricarica l'immagine e ripeti **Elimina definitivamente**: la porta a termine. Nel **Cestino** generale, un'immagine in questo stato risulta tra quelle saltate (*L'elemento non è più nel cestino*) quando provi a ripristinarla.

## Le immagini nel Cestino generale
<!-- entries: trash-images -->

Nella pagina **Cestino** la scheda **Media** raccoglie le immagini eliminate che gestisci, con **Anteprima**, **Nome**, **Appartiene a** e **Nel cestino dal**. Si usa come le altre schede, come spiegato in [Cestino](manual:cestino).

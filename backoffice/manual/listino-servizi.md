---
id: listino-servizi
title: Listino dei servizi
order: 75
entries: [price-list]
---

Il **Listino** contiene il canone mensile, in euro e IVA esclusa, di ogni **piano** e di ogni **servizio** della piattaforma. Vale per tutti i rivenditori, salvo i prezzi personalizzati impostati nella loro scheda. Lo trovi nel menu **Impostazioni**, alla voce **Listino**.

> [!NOTE]
> Questo listino non è quello dei prezzi di un gruppo: i listini del gruppo si gestiscono nelle impostazioni del gruppo.

## Modificare i prezzi del listino

1. Apri **Impostazioni** e scegli **Listino**.
2. Cambia i prezzi dei piani e dei servizi.
3. Premi **Salva**.

Compare *Listino salvato.* **I mesi già chiusi non cambiano**: il nuovo prezzo vale da qui in avanti.

I prezzi si scrivono in euro, con la virgola o con il punto (per esempio *20*, *20,5* o *20.50*), al massimo con due decimali. Non possono superare 100.000 euro. Tutti i campi sono obbligatori: un campo vuoto mostra *Campo obbligatorio.* e uno scritto male *Formato non valido.* oppure *Valore troppo alto.*

## Aggiungere e togliere un piano

Nel riquadro **Piani** ogni riga ha il **Codice del piano** e il **Prezzo mensile del piano** (€).

- Per aggiungere un piano premi **Aggiungi piano** e compila la nuova riga. Al massimo 30 piani.
- Per togliere un piano premi **Rimuovi** sulla sua riga e poi **Salva**.

Il codice è il piano memorizzato sui punti vendita (per esempio *basic*): usa lettere, numeri, trattino e trattino basso, fino a 30 caratteri, e non ripetere lo stesso codice (*Valore già in uso.*).

> [!WARNING]
> Un piano senza prezzo compare nei prospetti come **Piano senza prezzo**. Se rimuovi un piano che i punti vendita usano ancora, i prospetti lo mostreranno così: cambia prima il piano dei punti vendita.

## I servizi

Nel riquadro **Servizi** c'è un prezzo mensile per ognuno di questi servizi: **Cassa aggiuntiva**, **Kiosk**, **API**, **Tabacchi**, **Widget prenotazioni**, **Flood Pay**, **Fatturazione elettronica Aruba**, **Prenota con Google**, **Bizerba** e **Account fLite**. Non si aggiungono né si tolgono: puoi solo cambiarne il prezzo.

### Account fLite

**Account fLite** è il canone **mensile di ogni account fLite** dei clienti di un rivenditore. Il valore predefinito è **10,00 €** al mese. Ogni account paga dal mese dopo la creazione fino a dicembre (canone × (12 − mese di creazione)) e dall'anno dopo rientra nella rata dei rinnovi; gli account demo non si fatturano. Come per gli altri servizi, un rivenditore può avere un prezzo diverso nei suoi **Prezzi personalizzati**.

## Se un altro utente ha modificato il listino

Se mentre lavoravi qualcun altro ha salvato il listino, il salvataggio è rifiutato e compare l'avviso *Il listino è stato modificato nel frattempo: ricaricalo prima di salvare.* Premi **Ricarica**: i campi tornano ai valori attuali e le tue modifiche non salvate vanno rifatte.

Se il listino non si carica leggi *Impossibile caricare il listino*: usa il pulsante per riprovare.

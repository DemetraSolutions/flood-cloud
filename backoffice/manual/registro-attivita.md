---
id: registro-attivita
title: Registro attività
order: 79
entries: [activity-log]
---

Il **Registro attività** è la cronologia di ciò che succede nel backoffice: chi ha creato, modificato o eliminato un dato, chi ha fatto un accesso, quali operazioni sono fallite. Serve a rispondere a domande come *chi ha modificato questo prodotto?* o *chi ha eliminato questo cliente?*. È di sola lettura: le attività non si modificano né si cancellano.

Vedi solo le attività che rientrano nel tuo perimetro. Le attività sono ordinate dalla più recente e si conservano per un tempo limitato (di norma un anno).

## Leggere il registro

Ogni riga ha **Data e ora**, **Categoria** (**Dati** per le modifiche ai dati, **Sicurezza** per accessi, sessioni e limiti), **Azione** (per esempio *Prodotto modificato*), **Esito** (**Riuscita**, **Fallita** o **Negata**), **Attore** (chi ha fatto l'operazione), **Gruppo** e **Risorsa** (il tipo di dato interessato).

L'attore può essere un **Utente**, il **Sistema**, un **Negozio** (il server di un punto vendita), una chiave delle API pubbliche, un **Integratore** di piattaforma o **Anonimo**.

L'elenco è diviso in pagine: usa i comandi sotto la tabella per spostarti e scegliere quante righe vedere.

## Cercare un'attività

Sopra la tabella ci sono i filtri. Si combinano tra loro e restano nell'indirizzo della pagina, quindi puoi copiare il collegamento e condividerlo.

| Filtro | A cosa serve |
|---|---|
| **Categoria** | Mostra solo le attività di una categoria. |
| **Esito** | Solo quelle riuscite, fallite o negate. |
| **Azione** | Una sola azione, per esempio *Prodotto eliminato* o *Utente creato*. |
| **Dal** e **Al** | Un periodo. Non può superare **400 giorni**. |
| **Request id** | L'identificativo di una richiesta, utile quando l'assistenza te lo chiede. |

Se la data finale precede quella iniziale leggi *La data finale precede quella iniziale.*; se il periodo è troppo lungo, *Il periodo non può superare 400 giorni.* Quando nessuna attività corrisponde leggi *Nessuna attività corrisponde ai filtri.*

Altri filtri veloci:

- **Filtra per questo attore** (sulla riga) mostra solo le attività di quella persona; il pulsante **Rimuovi il filtro per attore** lo toglie.
- **Solo il gruppo selezionato** limita il registro al gruppo su cui stai lavorando (compare se puoi scegliere il gruppo).

### Trovare chi ha modificato o eliminato un dato

1. Nel filtro **Azione** scegli l'azione, per esempio *Prodotto modificato*, *Prodotto eliminato*, *Contatto ...* o *Utente spostato nel cestino*.
2. Se ti serve, restringi il periodo con **Dal** e **Al**.
3. Leggi la colonna **Attore** e apri **Dettagli** sulla riga per vedere cosa è cambiato.

## Aprire i dettagli di un'attività

Premi **Dettagli** sulla riga. Si apre una finestra con data e ora, categoria, azione, esito, attore (con il ruolo), gruppo, risorsa, il **Request id** e l'**Indirizzo IP**. Se l'attività ha cambiato dei dati vedi anche la tabella **Modifiche**, con **Campo**, **Prima** e **Dopo**, e le **Informazioni aggiuntive**.

> [!NOTE]
> I valori sensibili (password, PIN, token, chiavi e credenziali) non vengono mai salvati nel registro: se compare un campo di questo tipo il valore è **oscurato**.

## Le segnalazioni di sicurezza

Alcune attività sono **segnalazioni di sicurezza**: per esempio un limite di richieste superato, un accesso non fatto da un browser, un cambio delle impostazioni di sicurezza o una chiave di negozio sostituita o revocata. Se dall'ultima volta che hai aperto il registro ne sono arrivate di nuove, in alto vedi l'avviso *N nuove segnalazioni di sicurezza dall'ultima visita* e, accanto alla voce **Registro attività** del menu, un numero.

- **Mostra** filtra l'elenco sulle sole segnalazioni (il filtro compare come pulsante **Solo segnalazioni di sicurezza**; toccalo per toglierlo).
- **Segna come viste** azzera l'avviso e il numero nel menu.

Le righe delle segnalazioni mostrano sotto l'azione una frase di spiegazione, per esempio la soglia superata e se la richiesta è stata solo segnalata o bloccata.

# Sandrone: cose da correggere

Revisione del 26/12/2026 sul commit `d0ad8e0`. I numeri di riga si riferiscono a quel commit; il nome della funzione resta valido anche se le righe si spostano. Le correzioni sono nella copia di lavoro, non ancora in un commit.

Legenda: `[x]` corretto e verificato, `[ ]` da fare.

## 1. Dati sbagliati senza avviso

### SQL Insert / Update Generator
- [x] **Virgolette nel testo che inglobano le righe successive.** `parseCsv` in `sqlInsertGenerator.js:62-71` e `sqlUpdateGenerator.js:62-71`: ogni `"` inverte `inQuotes`, anche a metà campo. Con `1;Monitor 24"` tutto finisce nello stesso campo fino alla `"` successiva (5 righe → 2 INSERT). *Correzione:* una `"` apre un campo quotato solo se il campo è ancora vuoto; altrimenti è un carattere normale. Segnalare le virgolette mai chiuse.
- [x] **Stesso difetto nel CSV Comparator.** `parseQuotedRecord` in `csvComparator.js:17`.
- [x] **Colonne con lo stesso nome.** `rowsToObjects` (`sqlInsertGenerator.js:103`) usa il nome come chiave: vince l'ultima colonna e il valore viene ripetuto. *Correzione:* rifiutare le intestazioni duplicate con un errore chiaro.
- [x] **Campi in più rispetto all'intestazione scartati in silenzio.** `parseCsv`, normalizzazione delle righe (`sqlInsertGenerator.js:94`). *Correzione:* avviso con il numero di riga.
- [x] **Virgola decimale senza virgolette.** `formatValue`: con Quote disattivo `12,50` diventa due valori. *Correzione:* convertire in `12.50` e dirlo nel riepilogo.
- [x] **`INTERVAL` trattato come numerico.** `numericTypes` nelle due pagine non è ancorata alla fine: `INT` corrisponde anche a `INTERVAL`. Mancano `TINYINT` e `MEDIUMINT`.

### JSON Viewer / Comparator
- [x] **Interi lunghi arrotondati.** `JSON.parse` usa i double: oltre 2^53 `1234567890123456789` diventa `1234567890123456800`. Colpisce `formatJson` (`jsonViewer.js:7`), albero, ricerca, estrattore, il pulsante Format del Comparator e i confronti *full* / *ordered* (`jsonComparator.js:90`), che danno per uguali ID diversi. *Correzione:* formattazione sul testo originale; parsing con `BigInt` per gli interi non rappresentabili.
- [x] **Format perde le chiavi duplicate e riscrive `1.0` come `1`.** Stessa causa, stessa correzione.

### XML Viewer
- [x] **Format elimina CDATA, commenti, istruzioni, dichiarazione `<?xml …?>` e DOCTYPE.** `serializeNode` (`xmlViewer.js:36`) gestisce solo testo ed elementi. *Correzione:* reindentare il testo originale invece di riscrivere il DOM.
- [x] **Format aggiunge spazi nel contenuto misto** (`<p>ciao <i>bel</i> mondo</p>`). Stessa funzione.
- [x] **CDATA assente da albero, tabella, ricerca ed estrattore.** `createElemNode` e `collectText` in `xmlViewer.js`, `directText` in `xmlViewer.html:829`.
- [x] **Riga dell'errore sbagliata se il testo inizia con righe vuote.** `parseXmlSafe` fa `trim()` prima del parsing.

### Race Calendar
- [x] **Date spostate di un giorno.** `formatDateValue` (`jsonRaceCalendar.js:76`): `new Date(str)` interpreta in ora locale, `isoFromDate` legge in UTC. In Italia `2026/03/05` → `2026-03-04`.
- [x] **Giorno e mese invertiti.** `05/03/2026 14:00`, `05-03-2026` e `05.03.2026` finiscono in `new Date()`, che legge MM/DD. *Correzione:* riconoscere i formati numerici, giorno prima, con ora facoltativa.
- [x] **Date inesistenti accettate.** `31/02/2026` → `2026-03-03`.
- [x] **Orari.** `24` → `24:00`; `2:30 PM` → vuoto senza avviso (`formatTimeValue`).

### JSON Tracker
- [x] **Accenti rotti nelle risposte base64.** `tryBase64Decode` (`jsonTracker.html:222`) restituisce la stringa binaria di `atob`. *Correzione:* passare i byte a `TextDecoder` con il charset del `mimeType`.
- [x] **Slot M1–M3 vecchi nel Viewer.** `jsonTracker.html:525`: le chiavi `sessionStorage` dell'invio precedente non vengono rimosse e la nuova scheda le copia.
- [x] **Risposte grandi: il pulsante non fa nulla.** Superata la quota di `sessionStorage` (circa 5 MB) `setItem` lancia `QuotaExceededError`, non gestito. Vale anche per l'invio al Comparator, da Tracker e Viewer. *Correzione:* passare i dati tramite `window.opener`, senza quota.
- [x] **Ora locale etichettata "UTC".** `jsonTracker.html:452` taglia il fuso dalla stringa ISO.

## 2. Stampa e immagini

### Poster Maker
- [x] **Segni di taglio fuori posto.** `marksDef` (`posterMaker.html:354`): in alto e a sinistra sono 5 mm fuori dall'immagine, in basso e a destra 0,7 mm. *Correzione:* segni nel margine, allineati ai bordi dell'immagine.
- [x] **Fogli vuoti in stampa.** CSS `@media print` (`posterMaker.html:48`): `visibility: hidden` nasconde la pagina ma ne conserva l'altezza (1 foglio → 3 pagine).
- [x] **Sfondo nero con PNG trasparenti.** `renderFullCanvas` (`posterMaker.js:34`) riempie di bianco solo in modalità *contain*, ma l'uscita è sempre JPEG.
- [x] **Margine o sovrapposizione vuoti accettati.** `buildTiles` prosegue con `NaN`.

### Photo Slicer
- [x] **Sfondo nero con PNG trasparenti salvati in JPEG.** `sliceImageFile` in `photoSlicer.js`.
- [x] **Condivisione invece del download sui portatili touch** `photoSlicer.js:156`: `maxTouchPoints > 0` è vero anche con il mouse come puntatore principale. Provato simulando i dispositivi nel browser, non su un portatile touch vero.
- [x] **"Downloaded N file(s)" anche se la condivisione viene annullata.** `sliceAndDownload`, ramo `AbortError`.

### Booklet Maker, da PDF
- [x] **Pagine bianche che bloccano la conversione** ("Invalid header in flate stream: -1, -1"). `normalizeBlankContents` in `pdfImposer.js`.
- [x] **Pagine con `/Rotate` non ruotate e rimpicciolite.** `place` (`pdfImposer.js:78` nel commit): scambia larghezza e altezza ma non ruota il contenuto.
- [x] **MediaBox con origine diversa da (0,0) tagliata; CropBox ignorata.** pdf-lib usa un riquadro che parte sempre da zero. *Correzione:* passare riquadro e matrice a `embedPages`.
- [x] **PDF protetti: errore incomprensibile.** `ignoreEncryption: true` carica il file, ma i contenuti restano cifrati. *Correzione:* controllare `isEncrypted`.

### Booklet Maker, da markdown
- [x] **Titoli lunghi fuori dal foglio.** `layoutBody` (h1, h2, h3) e `buildCoverPage` in `mdBooklet.js` non vanno a capo; nel foglio A4 il testo invade la pagina accanto.
- [x] **`€` e altri caratteri stampati come `?`.** `WINANSI_MAP` (`pdfLite.js:20`) è incompleta. Anche gli accenti scomposti (NFD, tipici di macOS) diventano `?`.
- [x] **Gli elenchi numerati perdono i numeri.** `parseMarkdown` (`mdBooklet.js:82`): `1980. Un anno` diventa `• Un anno`.
- [x] **`####` e oltre stampati alla lettera.**
- [x] **Asterischi rimossi da `2 * 3 * 4`** e da quelli protetti con `\*`. `cleanInline`.
- [x] **La riga sotto i titoli taglia le lettere g, p, q.** `layoutBody` e l'indice in `mdBooklet.js` la disegnavano sopra il fondo della riga di testo.
- [x] **Parola `endxref` non valida nel PDF.** `buildPdf` (`pdfLite.js:111`). I lettori la tollerano.

### Panorama Stitcher
- [x] **Niente sfumatura dalla terza immagine in poi.** `computePanorama` (`panoramaStitcher.js:235`) chiude ogni bitmap a fine ciclo, ma il ciclo dopo ne legge le dimensioni, che sono ormai 0.
- [x] **Nome del file inserito come HTML.** `renderFileList` in `panoramaStitcher.html`.

## 3. Minori

- [x] **Editor lento con molte righe.** `buildLineNums` ricrea tutti i numeri di riga, due volte per tasto (`jsonViewer.html:441`, `xmlViewer.html:446`). Misurato: 366 ms per tasto con 20.000 righe. *Correzione:* aggiornare solo le righe cambiate (`lineGutter.js`). Ora 38 ms, a parità di misura.
- [x] **`%` vale un solo carattere.** `buildTextMatcher` (`jsonViewer.html:886`, `xmlViewer.html:793`): `user%id` non trova `userId`, come invece promette la guida.
- [x] **Virgole nell'albero JSON dopo la parentesi aperta.** `appendComma` (`jsonViewer.js`): `a: {,` invece di `},`.
- [x] **Nomi doppi nello zip dei Comparator.** `buildZip` in `comparatorUi.js:170`.
- [x] **JSON Comparator, modalità *exact*: confronto per posizione.** `lineDiff` (`jsonComparator.js:74`): una riga aggiunta in cima a un file di 5 dà 11 differenze.

## 4. Codice duplicato

- [x] `jsonRacingCalendar.js` identico a `jsonRaceCalendar.js`. Eliminato con la sua pagina (sezione 5).
- [x] `sqlFormatter.js` identico a `stringFormatter.js`. Eliminato con la sua pagina (sezione 5).
- [x] Parser CSV copiato in `sqlInsertGenerator.js` e `sqlUpdateGenerator.js`.

## 5. Punti decisi in seguito

- [x] **Pagine senza link.** Eliminate `sqlFormatter.html` e `linePadder.html` (già comprese in `stringFormatter.html`) e `jsonRacingCalendar.html` (uguale a `jsonRaceCalendar.html`), con `sqlFormatter.js` e `jsonRacingCalendar.js`. `jsonRaceCalendar.html` resta raggiungibile solo dalla guida: era stata nascosta apposta (commit `ef51825`).
- [x] **JSON Comparator, modalità *full*: array sfalsati.** Gli elementi vengono abbinati prima se identici, poi per id, poi per somiglianza (`arrayMatch.js`, usato da `findDifferences`). `[2→5]` indica le posizioni nei due file.
- [x] **Numeri con troppe cifre.** `parseJson` restituisce un `ExactNumber` (testo originale) per ogni numero che un double non conserva, decimali compresi. Sostituisce il `BigInt` usato prima per gli interi.
- [x] **Messaggi misti.** Errori di `pdfImposer.js` e `mdBooklet.js` in inglese come il resto del sito. "Indice" e "PAGINE", stampati nel libretto, restano in italiano.
- [x] **Poster molto grandi.** `buildTiles` disegna un foglio alla volta (`drawSheet`), senza la tela intera. Limite di 1000 fogli contro gli errori di battitura. Provato solo in Firefox.
- [x] **Booklet da markdown.** I link diventano `testo (indirizzo)`; un titolo non resta più solo in fondo alla pagina (`headingGroupHeight`).

## 6. Non affrontato

- [ ] **JSON Comparator, modalità *ordered*:** gli array si confrontano posizione per posizione, quindi un elemento inserito in mezzo fa risultare diversi tutti i successivi.

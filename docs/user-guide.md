# User guide

What the person looking for work sees, and what whoever manages Job Radar finds behind the gear (Impostazioni and
Stato). The interface is in Italian: words in «» are the ones on the screen.

## The page at a glance

- **The pages.** The header has the four lists of postings, **Da vedere**, **Salvati**, **Candidature** and
  **Archivio** ([below](#annunci-the-postings)), the first three with how many they hold, and **Profilo** (who the
  person is and what they look for). Each has an address of its own (`#salvati`), so a bookmark, a new tab or the
  browser's «Indietro» (back to the place where it was left) work with it; leaving edits not saved yet, a key just
  typed in Impostazioni too, asks first. From the keyboard the first stop is «Salta all'elenco» (or «Salta al
  contenuto»), past the header.
- **Whose postings.** The profile's name opens «Annunci per», the profiles to pick from, with «Nuovo profilo» at the
  end (on a phone, the icon of a person).
- **The gear**, for whoever manages Job Radar, opens **Impostazioni**, with **Stato** as its first subject
  ([below](#behind-the-gear-impostazioni-and-stato)), even before the first profile exists. It carries an amber dot
  for a step still to take, said in its name: the AI to install or every source switched off. Problems are the bell's
  (below). While «Primi passi» above the postings shows the AI's step or the sources' step still open, the
  gear stays quiet about that one: one alarm for one thing.
- **Updates.** While a newer version is out, whoever manages Job Radar has «Nuova versione» in the header (just the
  refresh arrow where there is little room). It opens the same «Aggiornamenti» as Stato's (below), with «Controlla
  adesso» and, in the desktop app, «Aggiorna ora». The person looking for work doesn't see it.
- **The bell** (#262), next to it, for everyone: what happened while you were away, with the number of unread
  ones on it («9+» past nine). A click opens the list, newest first, each row with when and, for someone who sees
  several profiles, whose («2 h fa · per Ana»):
  - «3 annunci nuovi da 80 in su»: postings scored from the profile's alert score (Profilo → Avvisi), new, not
    looking like fluff, first seen in the last two days. One row counts on until it is read, then a new one starts.
    It opens «Da vedere» of that profile;
  - «Candidatura senza risposta da 9 giorni: …»: an application due a follow-up, as on Telegram; it opens
    «Candidature». Without Telegram the bell is the reminder, and «Ricordamelo più avanti» brings a new one;
  - for whoever manages Job Radar only: «È disponibile Job Radar v0.61.0» (it opens Stato → «Aggiornamenti») and
    each problem Stato lists, when it starts (it opens Stato); when it is over the row says «risolto». A problem
    back within the hour is the same row again.

  A row is read once clicked; «Segna tutto come letto» reads them all, on every page and device of the same person.
  Read rows go after 30 days, any row after 90. Nothing leaves the computer: the rows are in the local database.
  - **«Notifiche sul computer»**, at the bottom of the list, off until turned on, on each device apart: the new rows
    also as the computer's notifications, while the person isn't looking at the page (at most three at once, the
    last saying how many more are in the bell). In the desktop app they come also with the window closed, as long
    as Job Radar is on; in a browser only while its page is open, and only from a secure address: http://127.0.0.1
    or localhost on the computer itself, or the `tailscale serve` https address, not a plain `http://192.168…`
    address of the home Wi-Fi (the switch then says so). A phone's browser doesn't show them: there Telegram does
    the job. A click on one in a browser opens its place, as in the bell. Nothing goes through anybody's push
    server: the page shows them itself, and nothing comes with Job Radar closed.
- **On a phone** the five pages are a bar at the bottom of the screen, always in reach, each an icon with its number
  on the corner and the page on screen marked; the header above has the logo, the profile, the bell, the gear and the
  person's initial. Messages at the bottom of the screen (the undo after a click, unsaved changes, tooltips) sit above
  the bar. In the desktop app's window the pages stay in the header, which never scrolls away.
- **The strip under the header** says in one line what is running in the background (searching a source, the AI
  reading postings, with a bar while a round of postings is evaluated), or, in amber, what is still to do: «AI da
  installare: 12 annunci aspettano», «Nessuna fonte accesa: non cerco annunci». A click opens Stato, or where that is
  done: the AI's screen of «Primi passi» while the box above the postings asks for it (else Impostazioni → Modello
  AI), Impostazioni → Fonti degli annunci for the sources. A member, who can't open either, reads whom to ask: «L'AI non
  è ancora pronta: la installa chi gestisce Job Radar», «Nessuna fonte accesa: chiedi a chi gestisce Job Radar». The AI
  to install is said only while a profile the person sees has no AI at all: when each uses the AI on the internet,
  nothing here waits for it, and neither the strip nor the gear mentions it. A lost
  connection reads «Connessione persa: riprovo da solo» in the strip, and in the same words over the page if it
  lasts. **Stato** shows everything.
- **Theme:** Impostazioni → Aspetto offers eight, each beside a small sample of it: Corallo (the first one),
  Cartelline, Stazione, Giornale, Radar, Tonale, Espressivo and Classico. Each is light and dark, and under «Chiaro o scuro»
  «Automatico» follows the system. Both choices are for this device alone, so the phone can differ from the computer.
  With sign-in at home they are in the menu under the person's name too, folded under «Aspetto». A CV is the same sheet
  of paper in every theme.
- **Live:** the page updates by itself as postings arrive and are evaluated; there is nothing to reload.
- **The desktop app** shows this page in a window of its own. Closing it leaves Job Radar searching in the tray (on
  a Mac, the menu bar): «Apri Job Radar» there brings the window back, «Esci» stops it, as «Spegni Job Radar» in
  Impostazioni → App sul computer does. The first time the window closes, a message says this before it hides, and
  the guide's last screen says so too. Links to other sites open in
  the browser, and «Esporta salvati e candidature (CSV)» saves the file in the Downloads folder, with a message that
  says where. The header is the window's title bar: drag it to move the window, double-click it to make it fill the
  screen; on Windows and Linux its right end has «Riduci a icona», «Ingrandisci» (or «Ripristina») and «Chiudi».
  Narrower than 1100 pixels it takes two rows, the pages in the second. The darker line under it says what Job Radar is
  doing (admins open Stato from it); only the page below scrolls.

## Getting started

**The new profile's form** asks for three things: the name, the town and the jobs to look for. «Crea il profilo» is
never greyed out: a job typed and not added yet (Invio or «Aggiungi» forgotten) is added when it is pressed, and what
is still missing is said under the button, with the cursor moved to its field («Manca il lavoro da cercare: scrivilo
e premi Invio, o tocca un suggerimento.»).

**«Primi passi»:** right after a profile is created, a short guide takes the place of the postings and goes through
what Job Radar needs, one thing a screen («Passo 1 di 5»): «Il curriculum» (upload the CV), «L'AI che valuta gli
annunci» (the AI model: «Scarica il consigliato» first, the others folded; its download says about how long it still
takes and goes on by itself; without a graphics card, «Usa un'AI su internet» opens Profilo → AI e voti), «Dove cercare
gli annunci» (which sources are on; with none, «Accendi freehire» turns on the one that needs no key, and the others are
in Impostazioni → Fonti degli annunci; these two only for whoever manages Job Radar), «Casa» (the home address, looked up
once; or, behind «Hai le coordinate? Incollale qui», the home's coordinates, with the address optional and nothing looked
up) and «Gli annunci sul telefono» (Telegram: the link to the chat with the bot, or the bot to create first in
Impostazioni; when the postings already arrive in a channel it says so, and that linking the chat moves them there).

The bar at its top counts the steps done («2 di 5 fatti»): a step skipped doesn't move it. At most one button of a
screen is dark: the one that does the step, until it is done. The way on reads «Salta per ora» while the step isn't done
and «Avanti», the dark one then, once it is, or once an address or coordinates are typed, which it saves first; «Chiudi»
leaves the guide. When a step sends to another page (Impostazioni → Telegram, Profilo → AI e voti), a line at its top,
«Stai seguendo i primi passi», has «Torna ai primi passi». The last screen says what is still missing («Manca ancora un
passo», «Mancano ancora 2 passi», or «Tutto pronto») and has the same list as the box above the postings: each step
still open reopens its screen, or Profilo → Avvisi when only the Telegram alerts are to turn on. The box opens the guide
again, at the next step.

The new profile's first search starts at once. Until a posting arrives, «Da vedere» says what is happening: «Sto
cercando annunci adesso», the time of the next search, or that no source is on (with «Accendi una fonte in
Impostazioni» for whoever manages Job Radar; a member is told to ask them). It says the same when every posting is
below the minimum score or looks doubtful: it counts those, with «Mostrali». «Nessun annuncio con questi filtri» comes
only from a search or a filter chosen here. The quick filters appear with the first posting.

Above the list, the **«Primi passi»** box has the same steps as the guide, in the same order and counted alike:
«Carica il CV» (Profilo → Chi sei), «Installa l'AI» (Impostazioni → Modello AI: Ollama first when it isn't there, then
the model; «Apri Ollama» when it has worked here and is closed now), «Accendi una fonte» (Impostazioni → Fonti degli
annunci; freehire needs no key), then the optional «Scrivi l'indirizzo di casa» (Profilo → Dove, for the distance from
home) and «Ricevi gli annunci su Telegram». It is one row, two on a phone: its title counts them («Primi passi · 2 di 5
fatti») and opens the list of the steps under it, each still open with why it is needed and where it is, and one button
opens the next step (in the guide when it can do it there, else its section). A profile that uses the AI on the internet
has no AI step. Once the required steps are done, the title says how many optional ones are left («Primi passi · 2
facoltativi») and the list has only those («Job Radar è pronto. Questi passi sono facoltativi.»); «Nascondi» hides them:
a line in its place has «Annulla», and «Mostra di nuovo i primi passi», at the bottom of every page, brings them back.
With sign-in at home (below), a member sees only the steps in their own Profilo: the AI and the sources are for whoever
manages Job Radar, and without a Telegram bot yet the Telegram step says that they create it.

## Several people at home: «Chi sei?»

With `AUTH_MODE=household` in the `.env` file ([Install](install.md#several-people-at-home)), or in the desktop app
with Impostazioni → Persone → «Accendi «Più persone in casa»», each person of the home taps their name (with its initial, the same as in the header) before entering, and types their PIN if they chose one. Without it (the default) everyone
enters straight away, as before.

- **The first time**, on the computer where Job Radar runs, «Prima volta qui» asks for a name and an optional PIN
  (4-8 digits): that person manages Job Radar, and the profiles that already exist become theirs.
- **From another device** (a phone) the household's password (`UI_PASSWORD`) comes first, once: then the names.
  Whoever manages Job Radar needs a PIN to enter from another device. A device stays signed in for 60 days after it
  was last used. A wrong password or PIN is said under its field, which gets the cursor back with what was typed
  selected.
- **The name at the top right** (with a person and a small arrow: it is a menu) opens the PIN, «Aspetto» and «Esci».
  «Cambia il PIN» (or «Metti un PIN») unfolds the form: the PIN in use, if any, and «Nuovo PIN», which can't be left
  empty. «Togli il PIN» is apart and asks first («Togliere il PIN?», with the PIN in use, «Sì, togli il PIN»); whoever
  manages Job Radar can remove theirs only on the computer where it runs, so on another device the menu says so
  instead of offering it. After a
  change the person's other devices sign in again. After 5 wrong PINs or passwords the screen says how many minutes
  to wait. When the only profile has the person's own name, the header shows the name once, on this menu, which then
  has «Nuovo profilo» too.
- **Each person sees only their own profiles**: their postings, CVs, ratings, applications and letters, and the
  live updates about them. A new profile is whoever made it. A profile that is nobody's (its person was removed)
  is seen by whoever manages Job Radar.
- **Who can do what.** «Gestisce Job Radar» also has the gear (Impostazioni and Stato). «Usa Job Radar» has the lists
  and Profilo only: no Impostazioni, no Stato, no searching the sources now (the strip under the header still
  says what is running). The screens call the first one «chi gestisce Job Radar».
- **Impostazioni → Persone** (admins only): add a person with a role, change the role (not one's own: another admin
  does it; making someone manage Job Radar asks first, saying what they will see and change), «Togli il PIN» when
  someone forgot theirs (asked first; their devices sign in again; they can choose a new one with «Metti un PIN»
  under their name at the top), «Togli» someone (asked first, saying they won't come in again and that their
  profiles stay, nobody's, back on the AI on this computer), and «Di chi è ogni profilo», which lists every profile by name only. Each row says how its action
  went next to its buttons; a person removed takes their row away, so «Bea non può più entrare.» shows under the
  heading «Persone», where the keyboard focus goes. «Annulla» in a question gives the focus back to its button. A
  profile given to someone else, or left by a person removed, goes back to the AI on this computer if it used one on
  the internet (its own key is deleted; the household's stays): giving it away asks first. Two people can't have the
  same name.
- **A person who doesn't manage Job Radar** reads, where a step is someone else's (Telegram's bot, the AI not
  ready), that whoever manages Job Radar does it, instead of the steps in Impostazioni they can't open.
- **An admin without a PIN** is signed in only on the computer where Job Radar runs: made admin, or their PIN
  removed, they sign in again elsewhere once they have one. From another device an admin can't remove their PIN.

## Annunci: the postings

The lists:

- **Da vedere**: the postings of the last 21 days still to look at, the **new ones since your last visit** on top
  (remembered per profile in this browser);
- **Salvati**: the postings saved with «Salva»;
- **Candidature**: the applications, with reminders to follow up (the header always counts them all; when some are
  due, an amber dot follows the number, on a phone the number itself turns amber, and the list's title says how many);
- **Archivio**: «Nascosti da te» («Non mi interessa»), «Scaduti» («Segna come scaduto», or closed by itself),
  «Più vecchi di 21 giorni», «Esclusi dal profilo» (by the profile's zones and words, with the reason).

The number beside «Da vedere» in the header is how many it lists with nothing searched or filtered.

**Each list opens with a title that says what is in it** (#310) and what needs you: «7 annunci da vedere, 5 molto
adatti» («7 da vedere…» on a narrow screen), «4 annunci salvati», «3 candidature, 1 da sollecitare»; an empty one has
its name. The search, the order, «Filtri» and «Aggiungi» are beside it, on a phone under it. The line under «Da vedere»
says who the postings are for, how many are «arrivati nelle ultime 24 ore» («nuovi» is the word for new since your last
visit) and what the filters hide by default: «mostra anche 12 meno adatti» (under the «Punteggio minimo») and «2 poco
affidabili», each a link that shows them. The one under «Candidature» counts the applications by stage.

**While you search or filter**, the title and its line stay as they are: a line right above the cards says how many
postings are left («3 annunci con questi filtri»), how many more the same filters would find among the hidden ones
(«mostra anche 1 nascosto»), and offers «Togli i filtri», which takes off the words, the quick filters and the filters
that narrow the list («Tipo di lavoro», «Zona», «Distanza massima», «Come si lavora», «Paese», «Lingue»); «Punteggio
minimo» and the doubtful postings stay as they are.

**A posting opens beside the list** (#313) where there is room for both: the cards on the left, the posting on the
right, the first one already open. A press anywhere on a card opens it, and each of the two scrolls on its own. Save it,
hide it or say you applied, and the next one opens by itself. On a phone, or in a narrow window, it opens in a sheet over
the list: «×», the browser's «Indietro» or a drag down closes it, and the list is where you left it. Each posting has an
address of its own, so a reload or a bookmark opens it again, in the list it is in now if you have saved or hidden it
since («Non trovo più l'annuncio di questo link» when it is gone). From the keyboard, Enter on a card's title goes to the
posting, where «PagGiù» and the space bar scroll it, and Esc back to its card.

**When nothing is left to see**, the page says so in one sentence with what is hidden («Nessun annuncio adatto per ora:
12 hanno un punteggio più basso e 2 sembrano poco affidabili.») and when the next search runs, with «Mostrali».

**Postings the AI hasn't scored yet** wait at the end of «Da vedere» under one line, «12 annunci in valutazione»,
with «Mostra»; the header doesn't count them until they have a score. A posting opened in this visit, or just added
by hand, stays in view.

**Without any AI** (#225): no model installed on this computer and no AI on the internet chosen for the profile. The
postings then get no score, no reasons, no trust and no pay estimated from the national agreement, but «Da vedere»
lists them all anyway, and the header counts them. The nearest come first when the profile has a home (the distance is
worked out after each search, and the bus time in the background, with timetables), else the newest; the
other orders still work, without «Più adatti prima», and «Punteggio minimo» and «Nascondi annunci poco affidabili»
are left out. The text under the title says so («Senza un'AI gli annunci non hanno un punteggio…»), with «Installa
l'AI» for whoever manages Job Radar and «Usa un'AI su internet» (Profilo → AI e voti). The card's score column reads
«senza AI». An AI that is only busy, closed or not answering is not this case: its postings wait folded, as above.
On Telegram they come only in the daily summary ([Telegram](#telegram)).

**Filters and sorting.** «Ordina»: «Più adatti prima» (the default), «Più recenti prima», «Stipendio più alto
prima», «Più vicini prima», «Più stelle prima» (your stars from «Ti piace?», the most first; the same stars, or
none, as «Più adatti prima»). «Candidature» has one order, the ones to follow up first, then the newest
application: it says so in place of the menu. Filters by «Tipo di lavoro» (the profile's tracks), «Zona», «Distanza massima»,
«Punteggio minimo», and a search box for words. Three more read a card's tags (#223), in every list: «Come si lavora»
(«Da remoto», «Ibrido», «Da remoto o ibrido», or «In sede (o non detto)»: most postings don't say, and count as on
site), «Paese» («In Italia», or «All'estero», which takes in a remote job open to all Europe or the world) and
«Lingue» («Solo italiano»: written in Italian and asking for no other language, a «gradita» one aside; or one
language: written in it or asking for it, required or welcome). The **quick filters** above the list, always in view, keep only
the postings that say where the job is («Indirizzo preciso»: the workplace address, typed by you, found on the map or
in the posting, not just the town), who hires («Nome azienda»: not a staffing agency signing the posting, see the
card below) or what it pays («Stipendio indicato», not the estimate from the national agreement); after a thin
divider, the ones you gave stars to («Con stelle») or the AI scored and you haven't rated yet («Senza stelle»:
rating them teaches the AI). Only one of these two is on at a time: turning one on turns the other off. They work in
every list, the archive's too; only «Da vedere» has one more, «Su Telegram», with the postings that were sent there. Each
shows how many postings it would keep; on a phone they scroll sideways. From the keyboard they are one stop: Tab reaches
them, the arrows move among them.

**A card** says what it takes to choose, always in the same order (#248). First what decides: the title (two lines at
most; the whole of it is in the open posting), its age, then on a line of its own **one status tag**, the one that
stops you first: in «Scaduti» why it is there («Chiuso il 3 dic», «Scaduto»), «Forse scaduto» (followed by the last
day to apply, when the posting states one: a search can miss a posting still open), the last day to apply («Candidati
entro il 24 dic» in amber, «Ultimo giorno per candidarti» filled in amber, «Termine passato: 1 dic»), else «Nuovo» (in
amber) for a posting new since your last visit. A posting no longer open, or maybe not, has a neutral outline: never
red. In «Candidature» the tag says where the application stands: «Inviata 3 giorni fa», «Colloquio fissato», or in
amber «Da sollecitare: inviata 9 giorni fa». Under it the employer, the place, how far and how long; the take-home
pay, the contract and the hours. Then why: the AI's first reason and first warning. Last the buttons and the stars, to
decide without opening it: beside the open posting they are icons that show with the pointer or the keyboard on the
card (always on a touch screen), in a narrow window they are written out.

**The open posting** (#313) has the rest, what decides first: the score, the whole title, who hires and where, then
side by side the pay and the contract with its hours («L'annuncio non lo dice» when it doesn't), and the way from
home. Under them the buttons and the stars, which stay on top while you read (on a phone the buttons are at the
bottom of the screen and the stars after the reasons). Then «Perché 82 su 100», with all the reasons and what to watch
out for, and «Testo dell'annuncio», the posting's own words. The rest opens when you need it:

- **Tutti i dati**: every fact, the last day to apply when the posting states one (whatever its tag says), the roles the
  AI matched, the distance in words, the minutes by car and by bike, and where the posting comes from;
- **Azienda**: [who the employer is](#who-the-employer-is-azienda), with the trust in figures («affidabilità 55 su 100»);
- **Come arrivare**: [the trip to work](#come-arrivare-the-trip-to-work) and «Posizione sbagliata?»;
- **Candidatura: contatti e lettera**: who to write to, and the cover letter;
- **CV per questo annuncio** and **Preparati al colloquio**, once the posting is saved or applied for.

At the end the actions needed less often: «Manda su Telegram», «Mappa», «Segna come scaduto». Whatever has an explanation
in a tooltip has a dotted underline.

The fit in words is in the score column, and under it, when there is something to say, the trust: «Affidabile»
(green) or «Sospetto» (red), said once, there. «Da verificare» isn't shown on the card (most postings are), and «Azienda
non indicata» is on the company line, below. The distance is short, «12 km», with «~12 km» when the workplace is a
guess (the town's or the district's centre): in the open posting its tooltip says to where and that the road is longer.
After it comes one time to get there: by bus (or on foot) when the profile goes by bus, else by car («circa 20 min in
auto»), else by bike; «Tutti i dati» lists them all. The pay on the card is the take-home estimate when there is one,
«circa 1.420 € netti al mese», with «stima» when it comes from the national agreement (CCNL) and not from the posting;
the open posting adds the yearly gross, «24.000 € lordi l'anno», and how each was worked out in its tooltip.

The source is in «Tutti i dati», on one line: «Fonte: freehire · trovato 3 h fa · freehire lo mostrava ancora 2 h fa ·
arrivato su Telegram». Adzuna and ClicLavoro Veneto, whose terms ask for a link back wherever their postings appear,
have it on the card too, next to the age.

A posting published for someone else says through whom (#232): «Azienda non indicata · tramite l'agenzia Orizzonti
ApL» for an employment agency (a known one or one in the ministry's Albo, any section: temp staffing, search and
selection…; the employer's name in place of «Azienda non indicata» when the posting gives it, and what it says about
an employer it doesn't name in brackets: «Azienda non indicata («studio professionale») · tramite l'agenzia Orizzonti
ApL», cut short there and whole in its tooltip in the open posting), whose tooltip says to ask which business the job
is for and who hires, the agency or the business itself: a temp agency hires and sends you there, a headhunter's
client hires you directly, and the Albo snapshot doesn't say which kind it is («Azienda» says it too); «tramite Atlas»
for another publisher (a job site). A staffing agency of the known ones (or calling itself «agenzia per il lavoro» or
«ApL») that signs the posting is never taken for the employer, even when the AI reads it so: it reads «Azienda non
indicata · tramite l'agenzia …», isn't counted by «Nome azienda», its office and website aren't looked up as the
employer's, and the AI judges the posting as any agency's. The exception is the agency's own staff: a title such as
«Recruiter», «Consulente di filiale», «Selezionatore/trice del personale» or «Stage in ricerca e selezione» names the
agency as the employer (not «Selezione personale per nuova apertura - Addetti/e vendita» or «Recruiting day»: those
are for a client). Another business named in an agency's posting is its client («Bar Tempi Moderni · tramite l'agenzia
Adecco»), even when its name has a word of an agency's. Other names of the Albo (CAFs, trade unions, schools) stay the
employer of their own postings. Whenever the posting doesn't name the employer, «Azienda non indicata» is said on this
line, once; for a posting from someone who isn't an authorised agency or a public body, its tooltip in the open
posting says to ask for the company's name before sending the CV, and screen readers hear it on the line itself. In
the open posting the place opens Google Maps where the work is (#232): the workplace's address when known, else the
district and town, with the employer's name when the posting names it; never the office of the agency that published
it (the same for «Mappa» at its end and on Telegram). After the place, fixed tags say how and where the job is done,
when known: «Da remoto», «Ibrido» or «In sede» (what the posting says; a job the source lists as remote is «Da remoto»
even when the posting names an office, unless it says hybrid), «Italia» or «Estero · Spagna» (a foreign country the
place names, anywhere; for a remote job also «Italia», «Europa» or «Tutto il mondo»: an Italian town needs no tag),
the languages the posting asks for, as the local AI reads them («Inglese ottimo», «Francese richiesto», «Tedesco
gradito»: the required ones first, two at most; Italian only on a posting written in another language), and «Annuncio
in inglese» (or in German, French or Spanish) when the posting is written in a language it doesn't already ask for, a
hint that the job needs it. Each explains itself on hover in the open posting, with the level («ottimo (C1-C2,
fluente)»); «Tutti i dati» lists them as «Dove», «Paese», «Lingue richieste» and «Lingua dell'annuncio».

**The buttons** are the same on a card and in the open posting: «Apri sul sito», the one way out to the posting's page
(«Sito» where there is less room), then «Salva» and «Non mi interessa» for a posting still to look at; «Ho inviato la
candidatura» and «Togli dai salvati» for a saved one; «Non era una candidatura» on an application, which puts it
back among the postings (the way an application ends is «A che punto è» → «Non è andata»); «Ripristina» in the
archive. Once the page of a posting still to look at was opened from here, a line by the buttons of the open posting, or
else on its card, asks «Hai mandato il CV?», with «Ho inviato la candidatura» (as under a Telegram alert) and «Non c'è
più: segna come scaduto» (on a saved one, just the second). This browser remembers it, after a reload too.
Every move between lists (saved, applied, hidden, expired, put back) is said at the
bottom of the screen, in the colours of the theme, with where the posting is now, and «Annulla» puts it back where it
was for 8 seconds (longer while the pointer or the focus is on it); if that fails, the message stays and says to try
again. «Chiudi» (×) closes it. An action made from the keyboard puts the focus on «Annulla»; Esc closes the message
and goes back to the list.

**A posting that is no longer open** (the site says the offer has expired, or the page is gone): «Segna come scaduto»
moves it to the archive's «Scaduti», out of «Da vedere» or «Salvati». It is not a rating: the AI learns nothing from
it, unlike «Non mi interessa». The button is at the end of the open posting, or on the line by its buttons once the
posting's page was opened from here; an application keeps its own state. For a while «Annulla» puts it back where it
was; later, «Ripristina» in the archive puts it back in «Da vedere». Under a Telegram alert the buttons become
«Scaduto (ripristina)». Added again with «Aggiungi», it counts as open again.

**Postings that came through another site.** freehire also takes postings from sites that only gather other
sites' postings, such as WhatJobs: then «Apri sul sito» leads there, not to the employer, and the offer there may
read differently or be gone. «Tutti i dati» says so («Fonte: freehire, da WhatJobs») and suggests looking for it on the
employer's own site. To stop getting them, open «Come funziona e opzioni» under freehire in Impostazioni → Fonti degli
annunci and switch on «Solo annunci dalle pagine delle aziende»: fewer postings (EURES's go too), from the next searches
on.

**Found by itself.** Job Radar asks freehire (and ClicLavoro Veneto, when on) once a day whether its postings still in «Da vedere» or «Salvati» are
open, and moves to «Scaduti» the ones it says have closed; the card there reads «Chiuso il 3 dic». A posting of
which only the beginning was saved («Qui c'è solo l'inizio») takes the whole text from that answer and gets its score
again. When a posting
states its last day to apply (freehire often does), the card shows «Candidati entro il 24 dic» («Ultimo giorno per
candidarti» on the day), and the day after it goes to «Scaduti» by itself («Scaduto il 24 dic»). Like the button,
it is not a rating, and an application keeps its state. A posting you take out of «Scaduti» («Ripristina», or added
again by hand) is not moved there again, even one you had marked yourself; one freehire no longer shows at all
stays where it is.

**Still there?** The source line in «Tutti i dati» says when its site last listed it: «freehire lo mostrava ancora 2 h
fa». Adzuna's postings are asked about too, but only the ones in «Salvati» (at most 10 a day, from Adzuna's free
searches): Adzuna gathers postings from other sites and drops them when the original goes, often within days. One
its site no longer finds has the status tag «Forse scaduto» (the tooltip says since when), and the line by its
buttons says what to do: «Forse non è più aperto: aprilo per controllare, e se non c'è più premi «Segna come
scaduto».», with the button. It stays where it is until you open it and decide, because a search can miss a
posting still open.

**«Ti piace?»** Every posting has 1 to 5 stars, on its card and by the buttons of the open one, a finger's size on a
phone; arrow keys move between them. After the stars, «Perché? (facoltativo)» opens on a line of its own under the
buttons, in the open posting when that is beside the list, and offers a few chips that fit them («Troppo lontano»,
«Stipendio basso», «Orari / turni», «Non è il mio lavoro», «Contratto», «Azienda», «Mi piace il ruolo», «Vicino a
casa», «Buono stipendio») and a short note; once closed, the line shows the reasons picked (as many as fit, all of
them on hover). Nothing is required, and the panel never blocks the list. Stars don't save a posting: after 4 or 5
stars on one still in «Da vedere», the panel offers «Salva» too. One panel is open at a time: rating another card, or
moving to it with the keyboard, closes the one before. «Togli il voto» takes the stars back. «Non mi interessa» counts
as a mild «no», and its message offers the same chips, unless the posting already has a reason (picked with its stars,
or a note): then it says «Motivo già dato: …», with «Cambia» to show the chips. Every few ratings the local AI sums up
what you like and dislike (Profilo, «Cosa l'AI ha imparato dai tuoi voti») and uses it, with the rated postings most
like each new one (by what they say with the optional «Confronto tra annunci» model of Modello AI, else by title and
role), to move the scores of the postings that fit by a few points: it never hides a posting, never outweighs a hard
requirement or a suspicious posting, and lifts the postings already at the top less. A card whose score the ratings
moved says so: the points under the score («+6 dai voti», «−3 dai voti»), and why at the end of the reasons, after a
small heart («Dai tuoi voti: …»; the star is only the one you give); Telegram doesn't. The stars can also be given
from Telegram, under each alert («1☆» to «5☆»; the AI's score there is the line with 🎯): it is the same rating, and
the card and the message always show the same stars.

- **Fit**: a score 0-100 shown in words: «Molto adatto» (75+), «Adatto» (50-74), «Poco adatto» (below 50), with the
  reasons it fits (green) and what to watch out for (amber). Each theme draws the score its own way (a folder's tab, a
  ticket's stub, a circle in pen…), always with green for «Molto adatto» and grey for «Poco adatto». Red is kept for
  «Sospetto» and for errors, amber for what needs you (a follow-up due, a step to take, «Nuovo», the last day to apply).
- **Trust**: «Affidabile», «Da verificare», or **«Azienda non indicata»** for a posting that doesn't name the
  employer, from someone who isn't an authorised employment agency or a public body: it is listed and sent with a
  reminder to ask for the name before sending the CV. **«Sospetto»** postings (a fee to pay, commission-only pay,
  text aimed at the AI, a publisher collecting CVs) are hidden and never sent. On the card it has one place: under
  the score, «Affidabile» or «Sospetto»; «Azienda non indicata» on the company line; «Da verificare» only as
  «affidabilità 55 su 100» beside «Azienda» in the open posting. How these are decided: [Scoring](scoring.md).
- **Pay**: as written, or estimated from the CCNL minimums (marked «stima»), also as net monthly pay. Contract and
  hours follow it on the card; the collective agreement (CCNL), experience and perks read from the posting are in
  «Tutti i dati».
- **Pay below the minimum** (#266): a written pay lower than the national agreement allows gets a red «sotto il minimo»
  on the card, and «Tutti i dati» writes out why: what the posting offers, the CCNL, its level and its minimum (scaled
  to the weekly hours), the tables' date, and a sentence on what a CCNL is. The CCNL and level are the posting's;
  without a level, the lowest of that CCNL; without a CCNL, or with words that name none such as «CCNL di categoria»,
  the one usual for the role, and then it says «Probabilmente». So a doubt never flags: a figure not said to be gross is
  compared with the minimum's take-home, a 3% margin covers rounding, and traineeships, apprenticeships, self-employment
  and a part-time without its hours are left out. A written pay below the profile's «Netto minimo» gets an amber «sotto
  il tuo minimo», with both figures in «Tutti i dati», and goes after the others in «Più adatti prima» (never hidden;
  the postings without a written pay stay where they are).
- **Quanto ti resta** (#267): the take-home less the cost of getting there, by the trip the card shows (the monthly
  pass by bus or train, the road km by car at the profile's cost a km, nothing on foot or by bike), there and back 5
  days a week, and the hours a month it takes. In «Tutti i dati» always («Quanto ti resta», «Tempo di viaggio», how it
  was worked out in the tooltip); on the card and under the pay of the open posting, when the trip takes 8% of the
  take-home or 30 hours a month («circa 970 € tolto il viaggio»). Not for remote work. Worked out in the browser from
  what is already there.
- **What the posting asks** (#265): licences, certificates and availability read from its words (a clause that only
  welcomes it, «gradita la patente C», makes it «un di più»; one saying it isn't needed is skipped). With «Cosa hai»
  filled in, a must the profile lacks gets an amber tag on the card («Patente C: non ce l'hai»), and «Tutti i dati» has a
  «Requisiti» row: each one with «ce l'hai» or «non ce l'hai». A hard one (licences C, CE, D, CQC, ADR, OSS, ASA)
  also caps the score: [Scoring](scoring.md).

**Applications.** «Ho inviato la candidatura» moves a posting to «Candidature», where the open posting starts with the
day it was sent, where it stands (sent, an answer, interview, offer, no) and notes. When one waits for an answer
longer than the profile's follow-up days (7 unless changed), the page suggests following it up and, with Telegram
alerts on, one reminder goes to the chat (daytime only). Under the suggestion, «Ho sollecitato» waits the follow-up
days again and «Ricordamelo tra 4 giorni» waits four days, like the same button on Telegram; either way Telegram's
reminder waits too, and the card stays where it is until the next visit. **Cover letters** are written by the local AI
from the CV, formal or friendly, short or detailed, and can be edited; facts come only from the CV. «Riscrivi» over
your own corrections asks first, under the button («Sì, riscrivi»).

**Preparati al colloquio** (#268), a part of the open posting in «Salvati» and «Candidature», with a way to it beside
where the application stands (a button once the stage is «risposta» or «colloquio», a link before): the interview's
day and time, and the way there for that time, 10 minutes early (with buses and trains on; else a link to the map from
home); what to bring (the CV in two copies, an ID, the codice fiscale, the permesso di soggiorno when it applies, the
licences and certificates the posting asks for and «Cosa hai» has, or «se ce l'hai» while it is empty); 5-8 questions
they will likely ask with a note on how to answer from the CV, and 2-3 to ask them, written on request by the
profile's AI («Scrivi le domande con l'AI»: nothing the CV doesn't say; kept with the job); what the contract must
give: the CCNL and level the posting names, else the usual ones for the role (said so), the minimum pay for the hours,
net and how many months, the tables' date, what the law gives everyone (4 weeks of paid holidays, at most 40 hours a
week) and what to ask. A CCNL the posting names and Job Radar has no tables for is only named: no minimum pay, since
the usual contract's would be another job's. Without any AI the page has everything but the questions. «Stampa» prints
the sheet alone; «Manda su Telegram» sends it to the profile's chat (where its alerts go).

Leaving a section, opening another posting or switching profile with something not saved yet (the profile, a letter, an
application's notes, a wrong place being reported or an address) asks in a small window of the page: «Sì, esci senza
salvare» or «Resta». The interview's day and time and the CV made for a posting are kept while Job Radar is open, so
another posting can be looked at meanwhile; a reload of the page forgets them, and «Salva il CV» in Profilo the CVs made
from the one before. A note with your stars saves itself.

**Postings found elsewhere** («Aggiungi», by the search): paste the text and/or a link from any site (Subito, Indeed,
a Facebook group, a newspaper). The link is read once, like opening it; a site that refuses automated reads is not
worked around, and the pasted text is used instead. Links to LinkedIn, Jooble, freehire and Adzuna are never read
(their terms, or a click counted for the employer): the pasted text is used. No zone or word filters apply: the
posting is scored like the others. **Without any AI** (#229) the form asks only for «Link dell'annuncio»: the
title, company, place, description, contract and pay are the ones the page itself declares (its schema.org
`JobPosting`, else its heading and main text), taken as they are. The notes under the form say what the page gave
and what it didn't («La pagina non dice lo stipendio.»); a page that gives no posting is refused with a plain
sentence asking for the link on the company's or agency's own site. The posting then sits in «Da vedere» without a
score, with its distance from home. Adding one from copied text needs an AI; a profile whose AI is only down is told
to try later.

**Export:** «Esporta salvati e candidature (CSV)», under the title of Salvati and of Candidature: a file that Excel or LibreOffice in
Italian opens into columns, with your stars and why.

## Who the employer is («Azienda»)

Its website (from the posting's email or links) and its Wikipedia page; for the postings that fit (score from 50,
not «Sospetto») also, with an optional [Brave Search](https://brave.com/search/api/) key, a web search, and all of
it summed up in one sentence, so the searches go to employers worth applying to.

- Companies found before the key was set can be searched again from Impostazioni (at most 900 searches a month,
  spread over the weeks). In the open posting «Azienda» says when the company was searched that way, with
  Brave's logo and «Powered by Brave», the attribution Brave's API terms describe (the logo is a trademark of Brave
  Software).
- The website and Wikipedia are read again every 30 days, and the summary follows them; Brave is asked again only
  after 3 months (changeable in Impostazioni).
- One search per employer: the same company hiring in another town (the same website or Wikipedia page, never
  just the same name) takes over that search and its summary, two lookups at the same moment share one search, and
  when the AI can't sum the results up they wait in memory (a day at most) for its next attempt instead of being
  searched again.

## «Come arrivare»: the trip to work

The trip from home to work by bus (or train, tram, metro, when the timetables have them: each ride says which), from
your area's timetables in GTFS format (what most transport companies publish), chosen in Impostazioni → «Autobus»,
or from Perugia's PDF timetables ([Transit](transit.md)); shown to profiles that go by bus or train, hidden when
there are no timetables. Pick the day and the working hours; the defaults are the profile's usual hours (Profilo →
Dove → «Come ti sposti»).

- The km on the cards and in Telegram are «in linea d'aria», a straight line from home: the road is longer. The bus
  and walking minutes follow the real route.
- A posting that names only the town gets «circa» the distance and the bus to its centre, and says so: «circa 6 km
  in linea d'aria fino al centro» (in Telegram «da casa al centro»), «fino al centro di …» for a district the posting
  names. It is shown for another town, and for your own when home is 3 km or more from its centre (an outlying
  village). Most postings name only the town: agencies often don't say who hires, and the address is rarely written.
- When walking all the way (up to 2 km) beats the buses, it is the recommended way and the card says «🚶 13 min a
  piedi»: near home, a bus trip may otherwise go through the centre and back.
- A posting that names a district or a nearby village (one of the areas suggested in the filters) is placed there;
  for a chain with several shops in town, at its shop nearest to that place on OpenStreetMap (within 2.5 km), else
  at the place's centre.
- An employer OpenStreetMap doesn't know is placed at the address its own website writes (with postcode and town),
  when the posting names the website and the address is near the job's town: «Sede: … · letta sul sito
  dell'azienda», and in «Azienda» «Indirizzo sul sito dell'azienda».
- «Sede:» says where the workplace was found; you can type the address yourself when you know it.
- «Apri in Google Maps» opens Google Maps in the browser with home and destination: only if you press it.

### «Posizione sbagliata?»

When a workplace, its km or its time to get there look wrong, say so: «Posizione sbagliata?» in the open posting,
under «Come arrivare» (with or without timetables). Tick what is wrong (the place, the km, the time), write the right
address if you know it, and anything else in a line. The address is looked up on OpenStreetMap and becomes the job's
workplace at once, as «Scrivi l'indirizzo giusto». The report stays on this computer, with what the card showed then,
for whoever manages Job Radar (Stato → «Segnalazioni «Posizione sbagliata?»»): with sign-in at home too, they see it
with the posting's title, the workplace and the km, and the form says so. Reporting the same job again adds to the
report still open.

## Profilo

One profile per person looking for work. New profiles ask for a name, a town and the jobs to look for; the rest is
here, in six parts. Their index, at the left like the one of Impostazioni, says how each is going, so you see what is
missing before opening anything:

| Part | Holds | Says, for example |
|---|---|---|
| **Cosa cerchi** | The searches, «Turni e weekend», the lowest pay, the notes | «5 ricerche», «Nessuna ricerca» |
| **Parole da escludere** | The words, «Lingua degli annunci», «Titolo» | «7 parole, 1 lingua» |
| **Dove** | Casa, Zone di lavoro, Come ti sposti | «Bergamo, entro 15 km», «Indirizzo di casa non trovato» |
| **Chi sei** | Curriculum, Su di te, Cosa hai, Il tuo CV, «Elimina il profilo» folded at the bottom | «CV caricato», «Manca il CV» |
| **Avvisi** | Avvisi e promemoria | «Su Telegram», «Spenti», «Telegram non collegato» |
| **AI e voti** | What the AI learned from the ratings, «Quale AI usa», «Rivaluta gli annunci» | «L'AI di questo computer», «Manca l'AI» |

The dot before it is green when that part is set, amber when something is missing, red when something fails, grey when it
is a choice of yours or optional, like the home address; «Modifiche non salvate» (amber) takes the line's place while that part has edits not saved yet, the
CV made here and «Correggi» in what the AI learned included. On a phone the index comes first, then the part you open,
with «Profilo» at its top (or the browser's «Indietro») to go back. «Nuovo profilo» is in the header, in the menu of the
profiles.

The parts are one form: what is changed in one stays while another is open, and «Salva» in the bar at the bottom saves
all of it from any part, and from the index («Annulla le modifiche» drops them; «Salva» waits while the name or the
search town is empty, and the bar says where); changing part never asks about unsaved edits, leaving Profilo does. After
a save the bar stays a few seconds with «✓ Salvato» («Nuova ricerca avviata» when the searches changed; it also says when
the home address could not be found), and asks there, whatever part is open, what a save raises: after a change the AI
reads (a CV added, the notes, the kinds of job, the zones; not a rename) whether to score the postings already found again
(«Rivaluta ora»), and after the alerts were switched on whether to send the best of the last 3 days now («Manda ora i
migliori»). The cards that save as they change say «Si salva subito, senza «Salva»» (Curriculum, what the AI learned, «AI
che dà i punteggi»); «Scollega» in Avvisi acts at once too.

Each part has its own address (`#profilo/dove`), and links from other pages («Profilo → Chi sei» in «Primi passi»,
«Profilo → Dove» in Impostazioni → «Autobus», «Usa un'AI su internet») open the part holding that section. «Profilo» in
the header, and another profile (new, deleted or picked), open the index, with «Cosa cerchi» beside it where there is
room.

- **Cosa cerchi**: the tracks (kinds of job), each with its search words (a suggestion like «cassiere/a» adds both
  forms); the «Preferito» track gets a few points more at equal fit (said under the card's hint). «Togli» on a track
  with searches asks first, under it; it is final only once the profile is saved. Suggestions come from well-scored
  postings and a curated list. «Netto minimo al mese» (optional): written pay below it goes after the others, marked
  «sotto il tuo minimo». «Turni e weekend» left unticked discards nothing: what doesn't suit goes in «Cosa ti
  interessa e cosa no» («niente domenica»).
- **Parole da escludere**: words that send a posting to «Esclusi dal profilo», with common ones to tick in four
  groups («Vendita e provvigioni», «Soldi a carico tuo», «Contratti e requisiti», «Orari e altro») and how many
  postings each has discarded; one a broader word already covers says «Già scartati da «provvigion…»». «Altre parole»
  takes any word (a trailing `*` matches any ending, «rappresentant*»). Under them, **Lingua degli annunci** (#260):
  Italiano always ticked, then Inglese, Tedesco, Francese and Spagnolo, all ticked at first. A posting written in a
  language left unticked goes to «Esclusi dal profilo» («Scritto in tedesco») before the AI reads it, so it costs no
  time and, with the AI on the internet, no money; an unticked language says how many postings it has discarded. Job
  Radar tells only these four apart, from the description's words: a posting in another language, in several, or too
  short to tell always passes. On «Salva» the rule is applied again to the postings already found, as the words are.
  A posting that asks for a language left unticked («tedesco fluente», «ottima conoscenza dell'inglese») is left out
  too, in any language it is written in; a bare mention («il tedesco è un plus») passes.
  Under **Titolo**, two more lists: «Il titolo deve contenere almeno una di queste parole» (with `*` as above; a title
  with none of them is left out) and «Escludi se il titolo contiene» (the title only, not the text). Both empty at first.
- **Casa** (in «Dove»): the home address (looked up once to find its position). When the lookup found only the
  street or the area, not the house, a warning says so under the address: the distances and walking minutes can be
  a few hundred metres off. A home found before Job Radar kept the precision gets a note too («Non si sa se casa è
  stata trovata al numero civico»). «Correggi il punto di casa» places the home exactly, with «Usa la mia posizione
  attuale» (from home, on a phone: browsers offer it only on HTTPS or on the computer itself) or with coordinates
  pasted from a maps app (on Google Maps, a long press on the house shows them). A home given only by its coordinates
  shows them in place of the address. The point stays until the address changes, and the distances follow it in a few
  minutes.
- **Zone di lavoro** (in «Dove»): «Città o paese dove cercare lavoro», the town the sites search around, which can be
  changed (a mistyped town no longer means a new profile): once saved the search starts there, the new town is an
  accepted zone, and its districts and nearby towns are looked up on OpenStreetMap; the zones accepted before stay,
  to take away by hand. Then «Cerca entro [15] km da …», and the zones: nearby districts and towns to tap, the places
  of the postings found so far behind «Mostra le zone trovate negli annunci», other zones as free text, and «+ Escludi
  una zona» for the excluded ones.
- **Come ti sposti** (in «Dove»): «Con cosa puoi andare al lavoro» (car, bus, train, bike: without a car, postings
  that need one count less; with one, cards show a driving time), «Quanto ti costa il viaggio» (the monthly bus or
  train pass and the car's cost a km, for «Quanto ti resta»; empty, an average: 35 € and 0,20 €), «Lavoro da remoto»
  (or remote only), and, with bus
  timetables, the usual working hours for «Come arrivare», summed up in three lines until «Cambia» (weekdays and
  weekend, full time and part time, and «Orari degli autobus»: «Periodo di scuola» or «Estate e vacanze di scuola»).
- **Curriculum** (in «Chi sei»): the CVs (PDF), added and taken away («Togli») at once. The AI reads them on this
  computer only (unless the profile uses an AI on the internet: «AI e voti»).
- **Su di te** (in «Chi sei»): «Nome di chi cerca lavoro» (the AI uses it in its explanations), the year of birth and
  «Prendi la NASpI».
- **Cosa hai** (in «Chi sei», #265): driving licences (B, C, CE, D, CQC, ADR), certificates (HACCP, muletto, PLE,
  sicurezza, primo soccorso, antincendio, OSS, ASA) and whether night work and trips are fine, to tick (shifts and
  weekends are «Turni e weekend» in «Cosa cerchi»). «Suggerisci dal CV» marks «dal CV» the ones the CVs name (read with fixed rules, no AI): the
  person ticks them, nothing is ticked by itself. Nothing ticked means «not said»: no card judges it and the AI
  guesses from the CV as before. Once something is ticked, the AI is told what is and isn't there.
- **Il tuo CV** (in «Chi sei», #264): the CV as fields (contacts, a short presentation, experiences with their
  lines, education, languages, licences and certificates, availability, the GDPR sentence), with the sheet next to
  them (under them on a phone) following each change. «Compila dal CV con l'AI» fills them once from the uploaded
  PDF (the profile's AI copies, never invents; nothing is saved until «Salva il CV»), «Comincia da zero» starts
  empty, and «Riprendi i testi dal CV originale» fills them again, after a question. Each experience, school and
  line can be left out of the PDF («Nel PDF») without deleting it, and experiences and schools move up and down. Two
  templates (one column, or a side column with contacts, languages and licences), five colours, headings in Italian
  or English. «Stampa o salva in PDF» opens the browser's print window with the sheet alone: «Salva come PDF» makes
  the file, on this computer. It saves on its own, apart from the profile's «Salva». Without any AI everything but
  «Compila dal CV» works. **CV per questo annuncio**, a part of the open posting once it is saved or applied for: the
  profile's AI puts first the experiences and lines that matter most for that posting, and the page lists what
  moved; it only changes the order (nothing added, nothing rewritten), and it isn't saved.
- **Elimina il profilo** (folded at the bottom of «Chi sei»): [what it deletes](privacy.md#retention-and-deletion).
- **Avvisi e promemoria**: the private chat with the bot («Collega Telegram», «Scollega» with a question first), a
  channel instead behind «Usa un canale invece della chat privata» (open when one is in use), Telegram alerts (one
  message per posting or a daily summary), «Quali annunci inviare» (only «Molto adatto», «Adatto» too, or «Scegli il
  punteggio…» with a slider that names the score's word, «da 70 · Adatto»), «Messaggi essenziali (senza i motivi
  dell'AI)», after how many days an application is due for a follow-up (5, 7, 10 or 14), and «Prova e rinvia» (a test
  message; the best of the last days again, not while edits wait for «Salva», as said next to it).
- **Cosa l'AI ha imparato dai tuoi voti**: what the AI learned from the stars and the hidden postings, in three lists
  («Ti piace», «Non ti piace», «Da evitare sempre», at most 5, 5 and 3), with how many ratings it comes from.
  «Correggi» lets you fix it (not while the AI is writing it, as said next to it): what you write yourself stays when
  the AI writes it again, and the scores in «Da vedere» and «Salvati» follow your change as soon as the AI is free.
  «Ricomincia da zero» deletes it, stops counting the ratings given so far and puts the scores back as they were
  without them (the stars stay on the cards).
  **Quanto l'AI ti capisce**: from 10 ratings with stars, how often the score a posting had was the one its stars
  ask for («Molto adatto» for 4–5 stars, «Adatto» for 3, «Poco adatto» for 1–2), as «7 volte su 10» over the
  newest 30, and the same for the 30 before them: if it goes up, learning helps.
  «Impara dai tuoi voti» («Ogni 10 voti» unless changed; «Mai», 5 or 20; saved at once): after that many new ratings
  the AI writes the summary again, and the scores in «Da vedere» and «Salvati» follow it (at most once a day; only the
  short question about your taste is asked again, never the whole scoring, and no Telegram alert goes out for it).
  «Mai» turns it off: the ratings stop changing the scores.
- **AI che dà i punteggi** (in «AI e voti»): «Quale AI usa» and «Rivaluta gli annunci» (the postings still to see,
  from the last 21 days, and the saved ones go back to the AI; the archive keeps its scores). «Quale AI usa» is the AI
  on this computer unless you choose otherwise: «Usa un'AI su internet…» asks «Quale AI su internet»: Claude
  (Anthropic, an American company) or DeepSeek (a Chinese company, servers in China; the warning adds that in January
  2025 the Garante per la protezione dei dati personali ordered it to stop processing the data of people in Italy). It
  explains that the CV, the profile and the postings then go to that company, asks for a model (with what a month of
  scoring would cost; DeepSeek's is half price in the afternoon, evening and weekend, and the estimate counts it),
  your own API key (from [console.anthropic.com](https://console.anthropic.com/settings/keys) or
  [platform.deepseek.com](https://platform.deepseek.com/api_keys), with credit you top up there) and a tick on «Ho
  capito». The key is checked with its company before it is saved and is never shown again, only its last 4
  characters. «Passa a DeepSeek…» (or «Passa a Claude…») changes AI, with a new key and the same warning. From then on
  the profile's new postings are judged by the AI chosen; «Rivaluta gli annunci» has the current ones judged again.
  The section shows how many requests went and what they cost; if the key or the credit stops working it says so (in
  Stato too) and the profile's postings wait. With your own key, «Massimo al mese ($)» sets the most it may cost in a
  month (empty: no limit; «Togli il massimo» removes it): at it the new postings wait until the 1st of the month, or
  until you raise it. It is Job Radar's own count from the list prices, so the note under it says where the company's
  own cap is (Anthropic's console; DeepSeek is paid in advance). For DeepSeek it also shows the credit left on the
  key, as DeepSeek says, and warns when it is about to finish. «Torna all'AI di questo computer» deletes the key.
  Giving the profile to another person in Persone puts it back on the AI on this computer too: the choice and the key
  were the previous person's.
- **The household's key**, for Claude or for DeepSeek: when an admin set one for the company chosen in Impostazioni →
  «AI su internet» and lets the profile use it, the form asks «Con quale chiave»: «La chiave di casa» (nothing to
  paste; the same warning and «Ho capito») or «Una chiave tua». Its requests are paid with the admin's credit, and the
  admin sees them in Stato; the monthly limit is the admin's (shown, not changed, in Profilo). «Usa una chiave tua»
  and «Usa la chiave di casa» switch between the two: going to the household's deletes your own key from this computer
  (it asks first), so going back means pasting it again. «Torna all'AI di questo computer» leaves the household's key
  where it is.

**Filters** apply before the AI: accepted and excluded areas, words to avoid, remote jobs abroad, duplicates across
sources (the same title, company and town however each site writes the province or the legal form, «Rossi S.r.l.»
or «Rossi Italia»; also the same text, title and town under another name: a job board's copy of a company's
posting is listed and sent once).

## Telegram

- **Where**: in a private chat with the install's bot. Profilo → Avvisi → «Collega Telegram» makes a link (one use,
  valid for an hour), shown as a QR code to scan with the phone's camera (made in the page: the link goes nowhere
  else), with «Apri Telegram e premi «Avvia»» and «Copia il link» for Telegram on the computer. Once «Avvia» is
  pressed in the chat, that chat becomes the profile's and the alerts are on. A chat serves one profile at a time.
  «Scollega» in Profilo (at once, after a question), or /stop in the chat, stops it. A channel is the other way («Usa
  un canale invece della chat privata»), e.g. one shared by a family.
- **Alerts**: one message per posting with buttons «Salva», «Non mi interessa» and «Ho inviato la candidatura», and
  a row of five stars to rate it («Ti piace?»: pressing the stars given again takes them back; the reasons are
  given on the card), or
  one summary a day; reminders for applications without an answer; a summary every Monday. At most 10 messages an
  hour to each chat: the rest are counted in one «Altri N annunci adatti» message. In the alert and in the summary
  the company reads «🏢 Azienda non indicata · tramite l'agenzia Orizzonti ApL» (#232), and
  «Azienda non indicata» once (with the reminder to ask for the name, the company line reads «Pubblicato da …»).
- **Without any AI** (#225) postings have no score, so none is sent on its own: they come only in the daily summary
  (Profilo → Avvisi → «Quando», an hour). It lists the new postings of the last 24 hours that passed the profile's
  rules, at most 8, the nearest to home first (else the newest), and says how many more wait in «Da vedere»; it says
  so when there are none. Without an hour chosen nothing about postings arrives, and Avvisi says so in one line
  («Senza AI arriva solo il riepilogo del giorno»). The Monday summary leaves out «adatti».
- **Something arrives every day**: with a message per posting (and an AI), a line at 20:00 when nothing was sent;
  after the computer was off for more than 6 hours a message says from when to when. A whole day of silence means the
  radar is stopped.
- **Technical problems** (a source or the AI not working, backups, disk space) go to a chat of their own, «Avvisi
  tecnici» in Impostazioni → Telegram, usually the private chat with the bot of whoever manages Job Radar; without one
  they show only on Stato. The channel with the postings hears only when alerts stop (not while the AI is still to
  install: there were no alerts yet): «Il radar è fermo da 26 ore:
  chi gestisce Job Radar è stato avvisato.»
- **«Manda su Telegram»** at the end of the open posting sends that posting now; it shows only when the profile can get
  messages (a bot, and its chat or the channel). One already sent says «arrivato su Telegram» in «Tutti i dati».
- **«Messaggi essenziali»** (on by default for new profiles) sends only title, company, place, pay, score and link;
  full messages add the distance, the bus times and the AI's reasons ([Privacy](privacy.md)).
- Setting it up: [Install → Telegram](install.md#with-docker-install).

## Behind the gear: Impostazioni and Stato

**Impostazioni** opens on the list of its subjects, each with how it is going in a few words: «Fonti degli annunci ·
2 accese su 5», green for what works, amber for what is still to do («Modello AI · Da installare») or held up («2 accese
su 5, 1 in pausa»), red for what fails.
On a wide screen the list stays at the left and the chosen subject is at its right, Stato to begin with; on a phone the
subject takes the list's place, with «Impostazioni» at the top to go back. Each subject has an address of its own
(`#impostazioni/fonti`). After Stato (further down) they are: Modello AI (download and choose the AI model, and «Confronto
tra annunci», the small optional model that picks the rated postings most like each new one by what they say; before
any model is there, «Consigliato» comes first with «Scarica il consigliato · 6,6 GB» and the others wait under «Altri
modelli»; while Ollama doesn't answer, how to open it, or install it, on this computer's system, with «Riprova», and
it asks again by itself when you come back to the page; «Togli» on a model asks first, since it must be downloaded
again; the advice says to pick «Leggero» when each posting takes more than a minute; each model's messages show in
its row), Fonti degli annunci (below), Telegram (without a bot, how to make one with @BotFather in five numbered steps;
with one, «Ora collega la tua chat»
to the profile while a profile has nowhere for its alerts; a channel and «Avvisi tecnici» folded under «Altre
opzioni»), then the optional ones: AI su internet (below), Aziende (the Brave key, and under «Altre opzioni di Brave
Search» when to search a company again and searching the companies found before the key, shown only while there are
some), Autobus (below), Dal telefono (whether a phone on the same Wi-Fi can come in now, «Accesso dal telefono:
aperto» or «chiuso», the address to open from a phone and its warnings, and «Come fare con Tailscale», the guide's
steps in a few Italian words with the link to the guide), with sign-in at home Persone
([above](#several-people-at-home-chi-sei); in the desktop app's window always, where «Accendi «Più persone in
casa»» turns sign-in on and «Torna a una persona sola», asked first, turns it off: the people stay for next time,
Job Radar restarts and the page loads again by itself), in the desktop app's window App sul computer («Avvia con il computer»,
as the app says, «Apri la cartella dei dati», whose `.env` explains the advanced settings in Italian, the way to the
copies in Stato, and «Spegni Job Radar», which asks first: closing the window doesn't stop it), and Aspetto (the theme).
In the desktop app Dal telefono names no settings: «Apri al telefono» with a password of at least 10 characters
(«Mostra» shows it) opens it to the same Wi-Fi (the phone asks for that password once), «Cambia la password» and
«Chiudi l'accesso dal telefono» (asked first) change it again; Job Radar restarts for a few seconds and the page
comes back by itself (only from the computer itself).

A key set here wins over the `.env` file and is never shown again: once set it takes one line, where it is
(«salvata in Job Radar», or «presa dal file delle impostazioni (.env)»), «Cambia» and «Togli». «Togli» asks first,
with what it costs («Togliere il token? Telegram smette di mandare gli avvisi a tutti finché non lo rimetti.»); one
saved here while the `.env` file has one too reads «… al posto di quella del file delle impostazioni (.env)», and
taking it away says that the file's comes back instead (it never shows either value). A bot
token is asked of Telegram when it is saved: one Telegram turns down isn't saved, and the line says «Collegato al bot
@nome». A source's first key starts its searches; one changed is tried at the next search, never by a search just to try
it («Chiave salvata: la proverò alla prossima ricerca.»); then the source's row says how it went («Attiva», or «Jooble
rifiuta la chiave: controlla di averla copiata intera.»). Ids that aren't secret (Adzuna's App ID, Telegram's chats)
stay visible; the
chats the bot found are named as people know them («Mario (chat privata)»). A good result's message fades after a
while; an error stays until the next try. On a phone the small links («Cambia · Togli») are as tall as a button.

**Impostazioni → «Fonti degli annunci»** has a row for each source, the ones that need no key first: its name and how it
is going («Attiva», «Sta cercando…», «In pausa», «Funziona in parte», «Non funziona», «Spenta», «Manca la chiave»), its
switch, what it is, how many fitting postings it brought in the last 7 days, its last and next search and how often it
searches («ogni 4 ore»), and, when something is wrong, what happened, with the error as it came under «Dettagli
tecnici». The rest is in a part that opens:
how it works, its key, its options («Solo annunci dalle pagine delle aziende» for freehire, how often to search for
Adzuna). A source without its key has a button in place of the switch, «Metti la chiave»: it opens that part at the
field. Switching a source off keeps its key, one in the `.env` file too. ClicLavoro Veneto searches only for profiles
living in or near Veneto: switched on with none there, it says so («Accesa, ma nessun profilo abita in Veneto o
vicino»). LinkedIn's risk is in an amber box, before its switch. «Cerca ora» searches on one source,
«Cerca su tutte» on every one switched on; a source searched a moment ago or paused isn't searched again, and the page
says when it can be.

**Impostazioni → «Autobus»** gives «Come arrivare» the bus timetables of the area. «Cerca gli orari della zona» lists
the timetables that pass near a profile's home (it needs one with its address), the nearest first, each with its
company, area and licence, «non più aggiornato» when its company stopped updating it. Tick the ones you need (up to
5: usually the town's buses, then the suburban ones or the trains; the country's long-distance networks come last,
and companies abroad aren't listed; if the town's buses are missing, their company hasn't published them in the
catalogue) and press «Usa gli orari scelti»: they are
downloaded and read in the background, and the page, the strip under the header and Stato say how far it is. Then
the page says which timetable is in use and until when; they are checked once a week by themselves, «Aggiorna gli
orari» does it at once, and «Togli gli orari» removes them (asked first). A timetable imported by hand is named as
such: the ones chosen here replace it.

**Impostazioni → «AI su internet»** holds an optional household key for Claude and one for DeepSeek, paid with the
admin's credit: each checked with its company, kept sealed, shown only by its last 4 characters (DeepSeek's says that
its company is Chinese and its servers are in China; each profile sees the whole warning before choosing it). Under
them, «Quali profili possono usarla» (or «usarle») lists every profile by name, with «la sta usando» (or which one it
uses) next to those that chose one; one leave covers both keys. Allowing a profile only offers the keys in its
Profilo: each profile still chooses, and until then its CV stays on this computer. Unticking a profile that uses a
key, or «Togli» on a key, puts the profiles that used it back on the AI on this computer (the confirmation names
them). Each allowed profile has its «Massimo al mese ($)», with what it spent this month: at it, its new postings
wait until the 1st (empty: no limit). DeepSeek's key shows the credit left on it. Each key says how its action went
under it, the list of profiles under the list. Whoever manages Job Radar is told in the technical warnings chat when a
profile passes 80% of its limit and when it reaches it (once a month each), and when DeepSeek's credit is low.

**Stato** shows everything: what is wrong («Cosa non funziona»: each problem in plain words, with a button to where
it is fixed, «Apri le fonti», «Apri Modello AI», «Apri Telegram», «Come aggiornare», and the error as it came folded
under «Dettagli tecnici»), what is still to do («Da completare»), what is happening now, the sources in a line («2
accese su 5», in amber with «1 in pausa» or «1 funziona in parte», or which one doesn't work; «Vedi le fonti» opens
them), today and the last 7 days, the AI (with its speed: over a minute a
posting it reads «Lento: circa 75 secondi per annuncio.» with «Prova un modello più leggero»), Telegram, the backups
(«Ultima copia: oggi alle 3:00 · 7 copie, nella cartella dei dati (data/backups)», how to go back to one in a few
words, deleting `job-radar.db-wal` and `job-radar.db-shm` too, with the link to the guide, and in the desktop app
«Apri la cartella delle copie»), the updates, the free
limits. Each problem is said once: what the box at the top says isn't there again further down. A source that stopped
working is in that box after a day; until then the sources' line says it. When nothing is wrong or still to do, a green
box says «Tutto funziona», with the last search, the AI and the
alerts in a few words («Ultima ricerca 5 min fa · AI pronta · avvisi attivi»); not while every source switched on is
paused. When the page can't know how things are going it says why, with «Riprova». «Da completare» holds
the steps that are not breakdowns, each with its button: the AI still to install (Ollama never answered here, or
there is no model to evaluate with: «Installa l'AI», «Scarica il modello»; nothing is told on Telegram) and every
source switched off («Accendi una fonte»: nothing is searched meanwhile, so Stato never says «Tutto funziona»; with only
ClicLavoro Veneto on and no profile near, the step says that, «Accendi un'altra fonte»);
a password for the other devices (`UI_PASSWORD`) shorter than 10 characters, which is changed in the `.env`
file, so that step has no button (in the desktop app's window «Cambiala» goes to Dal telefono; from another device
the step says to change it on the computer); and a newer Job Radar («È uscita la versione…», «Come aggiornare» goes
to «Aggiornamenti»), which is no breakdown, so «Tutto funziona» still shows with it. Elsewhere too a failed action
says what happened in plain words, with the error as it came under «Dettagli tecnici»: a test message Telegram
refused, a letter the AI didn't write, a posting the AI couldn't score («L'AI non è riuscita a valutare questo
annuncio. Riprovo domani…»). In «L'AI non è pronta: controlla in Stato» the page's name opens Stato at «AI», or at its
top when that is where the AI's trouble is said.
Telegram reads «Collegato» also when a profile's alerts go to the private chat with the bot; when something is
missing, its button opens where it is set. Start here when something seems off; then the logs
(`docker compose logs --tail 200 app`).

**Stato → «Aggiornamenti»** (and «Nuova versione» in the header, while one is out) says whether this is the newest Job Radar:
once a day it asks GitHub the number of the latest release ([Privacy](privacy.md)); **«Controlla adesso»** asks at
once (at most once a minute) and says what it found: «Nessuna versione nuova: hai già l'ultima.» or «C'è la versione
…». When a newer one is out it says when it came out, links «Cosa cambia» (the
release notes) and says how to update: with Docker «Come aggiornare» and the command `./scripts/update.sh`, with
«Copia il comando»; in the desktop app the
**«Aggiorna ora»** button, which downloads the new version, installs it and starts Job Radar again (the page shows
how far it is, «Scarico la nuova versione…», and loads again by itself; if it can't, it says why and links the
download page); else the guide ([Install → Updating](install.md#updating)) or the download page. On Mondays the technical warnings chat («Avvisi tecnici») hears of it too, once; without that chat, the
weekly summary gets one line saying the page Stato tells whoever installed Job Radar how to update it. After a month
without updating, it becomes a problem in «Cosa non funziona», with the same button.

**Stato → «Sostieni Job Radar»**, at the end of the page: Job Radar is free; its links to GitHub Sponsors and
Ko-fi open in the browser.

**Stato → «Per chi segnala problemi: distanze e posizioni»**, closed until opened, counts, for each profile's scored postings from 50 that aren't hidden or expired (without any AI, its postings to see, saved or applied), as their
cards show them, how many have no km, km «circa», and where their workplace comes from (typed, the company on
OpenStreetMap, the posting's address, a chain's shop, the centre of a named place, or only the town). Under «Solo il
paese» it says why: an agency or no employer named, a posting published for a business it doesn't name, an employer
not yet looked up on the map, not found there, or
found far from the posting's place; how many texts the AI hasn't read yet for an address; and which job sources those
postings come from. With timetables, how many bus times are missing, slower than walking or over an hour. It also says how the home's point was placed: «trovata solo
come via» means distances can be off by a few hundred metres (Profilo → «Correggi il punto di casa» fixes it), and
«precisione non nota» (a home found before Job Radar kept the precision) points to the same fix.
«Copia i numeri» copies the numbers alone, without names or places, for a GitHub issue. The open «Posizione
sbagliata?» reports stay in view above it («Segnalazioni «Posizione sbagliata?»»), each with what the app used and
a link to that point on OpenStreetMap; «Vista» closes one (kept 90 days). Signed in at home, admins see every profile's numbers and reports: the reports are sent
to them.

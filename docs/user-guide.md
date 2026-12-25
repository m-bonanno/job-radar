# User guide

What each page is for, and the things the screen can't say by itself. The interface is in Italian: words in «» are
the ones you see. «Primi passi» takes a new profile through the setup, one thing a screen, and every step can wait.

## The page at a glance

- **Da vedere, Salvati, Candidature, Archivio**: the lists of postings.
- **Profilo**: who is looking for work, and for what. The name beside it switches to another profile.
- **The lens** (Ctrl+K): looks in every list at once: title, company, place and the text of the posting. The
  start of a word is enough.
- **The icon by the bell**: what Job Radar is doing, and when it searches next. Amber: there is a step for you. Red:
  something doesn't work.
- **The bell**: what happened while you were away. «Notifiche sul computer» shows it on the desktop too.
- **The gear**, for whoever manages Job Radar: Impostazioni and Stato. With little room (a phone, a narrow window) and
  sign-in at home, it is in the menu under your name.

The page updates by itself. On a phone the lists and Profilo are at the bottom of the screen.

## Annunci: the postings

| List | What it holds |
|---|---|
| **Da vedere** | The last 21 days, with the new ones since your last visit on top |
| **Salvati** | What you saved |
| **Candidature** | Where you applied: the next interviews first, then the ones to follow up |
| **Archivio** | What you hid, what expired, what is older than 21 days, and what the profile's rules left out, with the reason |

Poor fits and doubtful postings stay hidden: the buttons under the title show them, and hide them again. The title
counts what the header counts, without them.

**How to read a posting**

- **The score**, from 0 to 100: «Molto adatto» from 75, «Adatto» from 50. Open the posting to read why, and what to
  watch out for.
- **The trust**: a «Sospetto» posting (a fee to pay, commission only, someone collecting CVs) is hidden and never
  sent.
- **The pay** is about what you take home in a month. «stima»: the posting doesn't say it, so it comes from the
  national agreement (CCNL). «sotto il minimo»: less than the agreement allows. «sotto il tuo minimo»: less than
  you asked for in Profilo. «tolto il viaggio»: what is left once you have paid for the trip.
- **The distance** is a straight line from home, so the road is longer. «~» or «circa»: the posting names only the
  town.
- **«tramite l'agenzia …»**: an agency published it for someone else. Ask which company it is, and who hires you.
- **«Azienda non indicata»**: ask for the name before you send your CV.
- **«Forse scaduto»**: its site doesn't list it any more. Open it to check.
- **«Patente C: non ce l'hai»**: it asks for something you haven't ticked in Profilo → Chi sei → «Cosa hai».

**What you can do with it**

- **«Salva», «Non mi interessa», «Ho inviato la candidatura»** move it to another list. «Annulla» takes the last
  move back; later, «Ripristina» in the archive does.
- **«Segna come scaduto»** when it is closed. It is not a rating, so the AI learns nothing from it. When Job Radar
  finds out by itself that a posting has closed, it moves it for you.
- **The stars** teach the AI. Every 10 ratings it sums up what you like and moves the scores by a few points: a
  posting like the ones you didn't like can end up among the poor fits, and not be sent on Telegram.
- **«Candidatura: contatti e lettera»**: who to write to, and a cover letter written from your CV.
- **«CV per questo annuncio»** puts first what matters for that job, and adds nothing. **«Preparati al
  colloquio»**: how to get there, what to bring, the likely questions. Both appear once the posting is saved or
  applied for.
- **«Aggiungi»** takes a posting found elsewhere (Subito, Indeed, a Facebook group, a newspaper): paste its text,
  its link or both.
- **«Esporta salvati e candidature (CSV)»** makes a file for Excel or LibreOffice.

An application without an answer comes back after 7 days, on the page and on Telegram (Profilo → Avvisi changes the
days).

**An interview**: write its day and time in the application, or in «Preparati al colloquio» of a saved posting; or press
«Colloquio fissato» on Telegram, which asks them. Job Radar reminds you the evening before, from 18:00, and 2 hours
before, in the bell and on Telegram; the day after it asks how it went. With the computer off nothing arrives until it
is on again, so «Aggiungi al calendario» puts it on your phone too. Only the next interview is kept: a past one goes to
the notes.

**Without any AI** there are no scores. «Da vedere» lists every posting, the nearest first when the home is known,
and Telegram brings one summary a day.

## Who the employer is («Azienda»)

Who they are in one sentence, from their website and Wikipedia. With an optional [Brave
Search](https://brave.com/search/api/) key (Impostazioni → Aziende) Job Radar searches the web too, only for the
postings that fit. «Recensioni su Glassdoor» opens a Google search in your browser for what its employees say.

## «Come arrivare»: the trip to work

The way there and back by bus, train, tram or metro, for the day and the hours you pick. It needs the area's
timetables: Impostazioni → Autobus → «Cerca gli orari della zona», then tick the ones you use.

When a posting names only the town, the trip goes to its centre. If you know the address, write it there.
«Posizione sbagliata?» does the same, and tells whoever manages Job Radar what was wrong.

## Profilo

One per person, in six parts. «Salva» saves them all together.

- **Cosa cerchi**: the jobs, each with its search words, and what you don't want in your own words («niente
  domenica»), which the AI reads. «Preferito» puts one kind of job a little ahead.
- **Parole da escludere**: words, languages and titles that leave a posting out before the AI reads it. `*` stands
  for any ending: `rappresentant*`.
- **Dove**: home, the town to search around, the zones, how you travel. If only the street was found, «Correggi il
  punto di casa» puts your home in the right spot.
- **Chi sei**: the CV (PDF), a photo if you want one (from a file or from that CV), licences and certificates, and
  «Il tuo CV», which makes a new one to print and is what the AI reads when no uploaded CV has text. At the bottom, «Elimina il profilo» ([what it deletes](privacy.md#retention-and-deletion)).
- **Avvisi**: what Telegram sends you, and when.
- **AI e voti**: what the AI learned from your stars, which you can correct, and which AI to use. It is the one on
  this computer unless you choose Claude or DeepSeek, with a key and a monthly limit: first read [what they
  receive](privacy.md#an-ai-on-the-internet). «Rivaluta gli annunci» has the postings scored again.

## «La mia carriera»: jobs and pay over time

From the menu under your name, or «Vedi la tua carriera» in Profilo → Chi sei. The jobs are those of «Il tuo CV»; under
each you add what it paid and from when. Three words to read the charts:

- **40 ore**: pay with fewer hours is compared as if the week were full.
- **Crescita oltre i prezzi**: how much more the pay buys than the first one did. At zero it only kept up.
- **stima**: worked out by Job Radar, like the gross from a net, or the average, which Eurostat last published for 2022.

With a pay written there, an open posting says how much more or less it would bring you in a month than now. It changes no
score. With an AI on this computer, «Fatti raccontare la crescita dall'AI» puts the figures in two or three sentences.

## Telegram

In Profilo → Avvisi press «Collega Telegram», scan the code with the phone and press «Avvia» in the chat. Whoever
manages Job Radar creates the bot first, in Impostazioni → Telegram.

- You get a message per posting, with buttons to save it, hide it, rate it, say you applied and then that an interview
  is fixed, or one summary a day.
- «Messaggi essenziali», on at first, leaves out the distance from home and the AI's reasons
  ([why](privacy.md#telegram)).
- Something arrives every day. A whole silent day means that Job Radar isn't running, or that the computer was off in
  the evening (or at the hour of the summary).
- «Scollega», or /stop in the chat, ends it.

## Several people at home: «Chi sei?»

With [sign-in at home](install.md#several-people-at-home) each person taps their name, types a PIN if they chose
one, and sees only their own profiles.

- The first person, created on the computer where Job Radar runs, manages it: they have Impostazioni, and add the
  others in Impostazioni → Persone.
- Another device asks for the household's password too, once. It stays signed in for 60 days after its last use.
- Whoever manages Job Radar needs a PIN to enter from another device.
- The menu under your name opens your profile and has the theme, the PIN and «Esci». Someone else who
  manages Job Radar takes a forgotten PIN away in Impostazioni → Persone: better if two people manage it.

## Behind the gear: Impostazioni and Stato

**Stato** is where to start when something seems off: what doesn't work, with a button to where it is fixed, what
is still to do, the last backup and the updates.

**Impostazioni** has one subject a page:

- **Modello AI**: the model, and how long a posting takes on this computer. Over three minutes it offers a lighter
  one, else an AI on the internet or no scores at all. «Confronto tra annunci» is a small extra model that finds the
  postings you rated most like a new one.
- **Fonti degli annunci**: the job sites, each with its switch, its key and how it is going. LinkedIn is off,
  because its terms don't allow automated reading: turning it on is up to you.
- **Telegram**: the bot, and «Avvisi tecnici», the chat that hears when something breaks.
- **AI su internet**: a key for the household, who may use it, and how much each may spend.
- **Aziende**, **Autobus**, **Dal telefono** ([how](install.md#from-a-phone)), **Persone** and, in the desktop app,
  **App sul computer**.
- **Aspetto**: eight themes, light and dark, chosen on each device.

A key set here wins over the one in the `.env` file, and is never shown again.

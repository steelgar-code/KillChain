# Localization plan

Status: L1 is built (Build 25): every text is in `src/client/i18n/en.ts`.
**Ukrainian (`uk`) is the next language** (owner decision). The plan is written so that a third
language needs only a new text file.

## 1. Where the text is today

- About 500 pieces of text, all in the client. Almost half are in
  `src/client/text.ts`; most of the rest are in `ui/sheet-units.ts`,
  `ui/sheet-panels.ts`, `ui/app.ts`, `ui/map-layer.ts` and `ui/overlay.ts`.
- A few are drawn on the canvas (map tags, KILL / HIT / MISS texts).
- Names of game units, enemy units and terrain are in `src/data`, in English.
- The engine returns codes (reject reasons, event types), never sentences, so
  `src/core` does not change.

## 2. Decisions proposed

| Topic | Proposal |
| --- | --- |
| Text files | `src/client/i18n/en.ts` and `uk.ts`. `en.ts` defines the type, so a missing or misspelled Ukrainian text is a compile error. No library. |
| Sentences with values | Each is a function of its values, so every language chooses its own word order. No sentence is glued together from parts. |
| Plurals | `Intl.PluralRules`. Ukrainian needs three forms: 1 хід, 2 ходи, 5 ходів. The English-only `plural()` helper goes away. |
| Grammatical cases | Names of units carry the case forms the sentences need. Log lines are written so the name stays in its base form where possible: `Піхота: знищено (90%)`. |
| Names in `src/data` | Stay as the English fallback for the simulator; the client takes names from the text file by kind. |
| Choosing the language | First start: Ukrainian if the browser prefers it, else English. A switch in the Menu changes it at once and is remembered apart from the saved game. |
| Field log | Lines are saved as text. After a switch, old lines stay in their language and new lines use the new one. |
| Page | `<html lang>`, the page title and the screen-reader labels follow the language. |
| Fonts | Barlow and Barlow Condensed have no Cyrillic letters. Ukrainian uses **Sofia Sans** and **Sofia Sans Condensed** (open license, same weights, all Ukrainian letters including ґ, є, і, ї). English keeps Barlow. Only the fonts of the chosen language are loaded. |
| Enemy letters on the map | Follow the language, one unique letter per kind (section 3). |

## 3. Glossary draft (to be reviewed by the owner)

| English | Ukrainian | English | Ukrainian |
| --- | --- | --- | --- |
| FPV spot | Позиція FPV | Infantry | Піхота (П) |
| Recon wing | Група розвідки | Raider | Рейдер (Р) |
| Outpost | СП (Спостережний Пункт) | Armor | Броня (Б) |
| Truck | Вантажівка | AA team | Зенітна група (З) |
| Warehouse | Склад | EW truck | Машина РЕБ (М) |
| UAV | БпЛА | Scout drone | Дрон-розвідник (Д) |
| Supply | Постачання | Sapper (not in the game for now) | Сапер (С) |
| Wave | Хвиля | Turn | Хід |
| END TURN | ЗАВЕРШИТИ ХІД | START WAVE | ПОЧАТИ ХВИЛЮ |
| STRIKE | УДАР | Hold fire | Тільки розвідка |
| Hit chance | Шанс влучання | Revealed / hidden | Виявлено / приховано |
| Launch | Запуск | Recall | Повернути |
| Go to spot | Летіти в точку | Area cleared | Район зачищено |
| Resume mission | Продовжити місію | Edit mission | Змінити місію |
| Hold & spot | Стежити | Fly through | Летіти далі |
| Auto-launch | Автозапуск | Wait for order | Чекати наказу |

Decided by the owner: **Outpost** is `СП`, with the full name `Спостережний
Пункт` where it fits (sheet titles, How to play); **Hold fire** is `Тільки
розвідка`. The other terms are proposals.

## 4. Steps

| Step | Content | Result to review |
| --- | --- | --- |
| L1 | Move all text into `i18n/en.ts`; plural and name helpers; tests that every text goes through it | Nothing visible changes |
| L2 | `uk.ts`, fonts, language switch, browser default, enemy letters | A playable Ukrainian build |
| L3 | Owner review of the wording; fix texts that do not fit | Final wording |

They come after Slice 7 and the balance pass, because Slice 7 adds and changes
text, and before the tutorial, which is mostly text. Until L1, new text goes
into `text.ts` where possible, to keep L1 small.

Texts of How to play and the glossary carry light markup (`**strong**`, `*name of
a control*`, `` `key` ``, drawn by `rich` in `ui/widgets.ts`); translations keep it.

## 5. Checks

- Existing tests keep running in English. New tests check, for every language,
  that all plural forms exist, enemy letters are unique and no text is empty.
- Ukrainian text is usually longer. The browser test for "one screen, no
  scrolling, large touch targets" runs in both languages at phone size; the
  tight spots are the dock buttons, the two-button rows and the map tags.

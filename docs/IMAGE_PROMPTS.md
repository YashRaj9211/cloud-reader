# Image prompts

Prompts for the illustrations the app has a place for. They continue the style of the three
existing ones (frog on books, open folder, cat on a book): a real-looking animal with
something from a reader's desk, cut out like a sticker.

## How to use them

1. Paste **the shared style** and then **one prompt** into an image generator.
2. If it can export a transparent background, choose that. If not, replace the first
   sentence of the shared style with *"Isolated on a flat, pure white background"* and take
   the background out with a background remover afterwards.
3. Check the result: open it on a coloured page. A grey checkerboard that is part of the
   picture is not transparency.
4. Make it small: about 900 × 900 px as **WebP** with transparency (30–80 KB instead of 6 MB
   as PNG). It is stored on phones for use without a connection.
5. Save it as `<name>.webp` in `frontend/public/library/`. The app shows it at once. A
   missing file shows a dashed box in development and nothing in production.

All eight are in place. The large PNG originals are not used by the app; keep them outside
`public/`, or they are deployed as well.

## The shared style

> Transparent background, PNG with alpha channel. A single photorealistic subject, cut out
> cleanly like a die-cut sticker, with a thin even white border around the outline. Soft
> daylight from the upper left, natural colours, crisp detail in fur, feathers and paper.
> The whole subject is in frame with a small empty margin on every side. No background, no
> floor, no cast shadow, no text, no letters, no logo, no watermark. Square, 1:1.

## The prompts

| File | Where it appears |
| --- | --- |
| `onboard-folders.png` | Intro, step 1, before a folder is chosen |
| `onboard-highlight.png` | Intro, step 2, on the corner of the sample page |
| `onboard-upload.png` | Intro, step 3, inside the drop area |
| `folder-empty.png` | An opened folder without documents |
| `chat-empty.png` | AI chat before the first question |
| `search-empty.png` | Search without results |
| `notes-empty.png` | Notes panel of an unmarked document |
| `text-empty.png` | Text view of a document that is not indexed |

**`onboard-folders.png`**
> A curious red squirrel standing upright behind a neat stack of three thick cardboard
> folders, one yellow, one cobalt blue and one orange, its front paws resting on the top
> folder and its bushy tail visible behind it. It looks straight at the viewer. Seen from
> the front at eye level.

**`onboard-highlight.png`**
> A small kingfisher with bright blue and orange feathers, perched on a chunky yellow
> highlighter pen that lies diagonally with its cap off, tip pointing to the lower left. The
> bird looks down along the pen. Seen from the side. Strong, simple silhouette that is still
> readable at 150 pixels.

**`onboard-upload.png`**
> A tortoise walking to the right, carrying a tidy stack of white printed pages held by a
> black binder clip on top of its shell. The pages are blank. Calm, determined expression.
> Seen from the side, slightly from above.

**`folder-empty.png`**
> A tiny brown field mouse asleep, curled up inside an open, empty yellow cardboard folder
> that lies flat like a bed. Seen from above at a slight angle.

**`chat-empty.png`**
> A small tawny owl wearing round, thin black reading glasses, standing on a closed dark
> green hardcover book. Head tilted slightly, as if listening to a question. Seen from the
> front. The book cover is blank.

**`search-empty.png`**
> A meerkat standing upright on a short stack of two old hardcover books, looking into the
> distance with one paw shading its eyes. Seen from the front, slightly from below. The book
> covers are blank.

**`notes-empty.png`**
> A red ladybird with black spots walking across a single square yellow sticky note with one
> curled corner. The note is blank. Macro photograph, seen from above at an angle.

**`text-empty.png`**
> A white goat looking at the viewer with a crumpled blank sheet of paper sticking out of its
> mouth, only head and neck visible, cut off cleanly below the neck. Innocent expression.

## Keeping a set consistent

- Make all of them in one session of the same generator. Give it `cat.png` as a style
  reference if it accepts images.
- For a variation, change only the animal or the object and leave the shared style as it is.
- If the border or the light differs, ask for that alone: "Same image, thinner white border."

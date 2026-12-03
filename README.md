# Aster

Aster is a visual tool that turns your notes and files into a constellation you can see all at once. Drop a `.md` or `.html` file on the canvas and it becomes a star; markdown opens as notes, HTML renders as a live page beside them.

I use it to keep my ideas, plans and files for different projects in one place I can see all at once. Made by one ADHD brain for another

![Spinning the constellation, switching to dark mode, then dropping in an HTML file and reading it in the sidebar](docs/demo.gif)

## Contents

- [Why?](#why)
- [Setup](#setup)
- [Usage](#usage)
- [Recipes](#recipes)
- [What can I attach?](#what-can-i-attach)
- [How it works](#how-it-works)
- [Limitations](#limitations)
- [Want to contribute?](#want-to-contribute)

## Why?

My idea for this came from `Obsidian`. I love how visual and organized it is, but I wanted it more tailored to how I process and connect things. Heres a few points:

- Your work is _in_ the graph. Most note apps ive used treat it as a picture of your notes; here it is the workspace which is super nice
- You can see everything at once, then open one thought without losing your place
- Feature to preview live `HTML` files in the sidebar as notes, since I use a specific design system for mine and it feels more visually organized for certain instances. (got sick of AI html deliverables all over the place)
- It keeps your data in a database you own
- The codebase is pretty simple _and_ you can customize the app yourself. Go add some features

## Setup

You need a free [Supabase](https://supabase.com) account and Python 3 to serve the folder

1. Clone the repo

   ```bash
   git clone https://github.com/cassmcxi/aster.git
   cd aster
   ```

2. Create a Supabase project and run [`supabase/schema.sql`](supabase/schema.sql) in its SQL Editor

3. Copy the example config, then fill in your project URL and publishable key

   ```bash
   cp config.example.js config.js
   ```

4. Serve the folder and open http://localhost:8000

   ```bash
   python3 -m http.server 8000
   ```

5. Sign up with an email and password, then press Enter

   <img src="docs/enter.png" alt="The enter screen" width="45%" />

> [!WARNING]
> Only the publishable key belongs in `config.js`. It is safe to expose because row level security protects the data. Putting your secret key in that file would give visitors full access to your database.

## Usage

- To place a thought, type in the bar at the bottom and press Enter. If a thought is open, the new one is linked to it.
- To open a thought, click it. Write notes, change its type or color, and attach files.
- To link two thoughts, click **Connect**, then click one and the other.
- To move around, scroll to pan, hold Cmd and scroll to zoom, and drag empty space to turn the constellation.
- To move a thought, drag it.

| Key   | Action                 |
| ----- | ---------------------- |
| `/`   | Search                 |
| `n`   | New thought            |
| `Esc` | Close the open thought |
| Space | Hold and drag to pan   |

The **Now** list holds up to five things you are doing today

## Recipes

### Read those AI-generated HTML files next to your notes with visual ease

Drop the file on an open thought, or on empty space to make a new thought from it. The page renders in the sidebar under your notes. **Expand** opens it full screen.

### Browse a multi-page HTML deliverable

Attach all of the pages to the same thought. Links between them open in place, so a set like `index.html` and `pricing.html` works the way it would on a server.

### Turn markdown files into thoughts

Drop markdown or text files on empty space. Each becomes a thought, titled from its first heading, with the content as its notes (we love a nice visual format).

### Keep an instance to yourself

Create your account, then turn off new sign-ups in Supabase under Authentication → Providers → Email.

## What can I attach?

Any file up to 50 MB.

- **HTML** renders in place, in a sandboxed frame.
- **Images** are shown in place.
- **Markdown and text** are added to the thought's notes.
- **Everything else** is stored and listed as a download.

## How it works

Aster is static HTML, CSS and JavaScript modules. [Supabase](https://supabase.com) provides the rest:

- **Auth:** email and password
- **Data:** one Postgres table, `docs`, holding each thought as `JSON`
- **Files:** a private storage bucket
- **Privacy:** row level security scopes rows and files to the signed-in user

The whole backend is one file, [`supabase/schema.sql`](supabase/schema.sql)

## Limitations

- It needs a connection (working on this). For offline, local-first notes, use [Obsidian](https://obsidian.md) or [Logseq](https://logseq.com)
- No import or export yet
- No sharing. Each account sees only its own thoughts

## Want to contribute?

This is an ongoing project im adding to. Ideas, issues, and pull requests are welcome. Format your changes before opening one; CI checks it

```bash
npm install
npm run format
```

## License

[MIT](LICENSE). The fonts are Geist and Geist Mono, under the SIL Open Font License.

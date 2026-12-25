# Terminal file preview

Status: implemented and verified on 2026-10-29.

Users should be able to inspect files mentioned by an agent or shell without copying the path into another application or first publishing the file as a task artifact.

The interaction is to click a local file path in either a task terminal or an independent terminal. Images open in a zoomable dialog; text and Markdown open in a read-only dialog. Unsupported formats offer an explicit action to open the file with the host's default application.

Only absolute paths open a preview: `/…`, home-relative `~/…`, Windows drive paths, and local `file:` links. Explicit relative paths (`./`, `../`, `src/…`) and bare filenames with recognized extensions are still detected and underlined on hover, but show no pointer and do nothing on click: the agent may have left the terminal's launch directory, so a relative name too often pointed at a missing file. Nonexistent absolute paths display a readable error. Quoted paths can contain spaces. Unquoted paths with spaces, and paths an agent's own renderer broke onto the next line (a real newline plus indentation, not a terminal soft wrap), are also clickable once the joined path names an existing file; prose after a path is never absorbed unless that longer file exists. Line and column suffixes identify a file, without becoming part of its name.

HTTP and HTTPS links open in a new tab (revised 2026-12-25, `terminal-url-links.ts`). A URL is ASCII, so it ends at the first full-width character after it, with or without a space; an address that itself contains unencoded Chinese is cut there too. A URL the agent's renderer broke onto the next line is one link from either row, joined only when the row is full to the terminal's last column. Hyperlinks a program sets itself (OSC 8) reach the terminal through tmux 3.4 or later, which is what makes a URL broken inside a table cell right; prose the agent put in such a link is taken off. A URL wins over a file path: the rest of a broken URL looks like one.

The first version does not inject shell integration to track `cd`, implement a shell command for opening files, render terminal image protocols, or edit files. After changing directory, users can output an absolute path. Directories and special files are not read as file previews.

See [implementation plan](plan.md) for requirements, boundaries, and acceptance checks.

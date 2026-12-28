# User guide notes

Raw notes for the user guide, one section for each part of Pulp as it is finished.

## Notes and profiles (1b)

Besides your chapters, a project can hold **notes** (research, ideas, lists) and **profiles** (one page for each character, place or item).

### Making a note or a profile

Use the buttons above the project tree: **Note**, or **Profile** and then **Character**, **Place** or **Item**. You can also right-click a folder and choose **New note**, **New character**, **New place** or **New item**.

- A note, place or item starts with the cursor in its title. Type the title and press Enter to go on to the text.
- A character starts at **First name**. The title follows the names you fill in: the full name if there is one, otherwise the first name and surname. If you type a title of your own, Pulp keeps it.
- The file on your disk is named after the title, and is renamed when the title changes.

### Where new ones go

Each kind has its own folder: notes and items go in **Notes**, characters in **Characters** and places in **Places**.

- To put a new one somewhere else, click that folder in the tree first.
- If the item you have open is in a subfolder of the right folder, the new one joins it there. With a character open in *Characters > Villains*, the next character goes in *Villains* too.
- Pulp finds these folders by their original names, and only at the top level of the project. If you rename one, move it into another folder or don't have it (older projects may not), a new item goes next to the one you have open instead. If the open item isn't in a folder, or nothing is open, it goes in the first folder in the tree.

### Fields

The top of a profile holds short details, such as Age or Occupation. Characters also have their names there.

- **Add field** adds one. Type its name, press Enter, then type its value.
- To change the order, drag a field by the dots on its left. Or put the cursor in the field and press **Alt+↑** or **Alt+↓**.
- The ✕ removes a field. A notice with an **Undo** button appears for about 8 seconds, or until your next change. After that the field can't be brought back this way.

For characters, **First name**, **Surname** and **Full name** are always there, in that order. Leave empty any you don't need.

**Other names** holds as many as you like, such as nicknames. Type one and press Enter to add it. Its ✕ removes it, and so does Backspace in the empty box, which takes off the last one. There is no Undo for this, so you would have to type the name again.

### Sections

Below the fields, a profile is divided into sections, such as About or Backstory. Click **Empty** under a heading to start writing there.

- **Add section**, at the end, adds a new one.
- The **…** button beside a heading lets you rename, move or remove the section.
- With the cursor in a section, **Alt+↑** and **Alt+↓** move it too.
- After you remove a section, **Undo** in the notice brings it back. So does Ctrl+Z in the text.

### Checklists

Checklists work in notes, not in documents or profiles.

- **Ctrl+Shift+9** starts a checklist, or turns the current line into one.
- Click a box to tick it, or press **Ctrl+Enter** with the cursor on that line. Do the same again to untick it.

### The formatting bar

Select some text and a small bar appears with the formatting you can use there. Press **Alt+F10** to reach it from the keyboard, the left and right arrows to move along it, Enter to choose, and Escape to go back to the text.

### Known limits

These only come up if you change a file in another app.

- **Details you can only read.** Sometimes Pulp can't safely edit the details because of how the other app wrote them, for example when one runs over several lines. They then appear as plain text you can't click into, with a line above saying why, and some may not appear at all. You can still edit the title and the sections.
- **Details written a little differently.** Pulp keeps the details at the top of the file, but saving may write them a little differently, even when you only edit the text. Notes after a # sign are removed, and numbers without quotation marks can change (1.10 becomes 1.1). Put quotation marks around a number to keep it exactly.
- **Text after a box from another app.** Some text from other apps appears in a box with a dashed edge and the message "Pulp can't edit this part yet". Now and then the other app left the end mark off, as with a code block or a hidden comment that was never closed. If you type after a box like that, or put a section after it, Pulp adds the missing end mark so that your text stays yours to edit. If you add nothing there, or only blank lines, the box is saved exactly as it was, without the blank lines.

## Links and search (1b)

Link your chapters, notes and profiles to each other, see what links to the page you are on, and find any words in the project.

### Linking to something in your project

Type **[[** where the link should go, then part of a title. Choose from the list with **↑** and **↓** and press Enter. The title goes into your text as a link. Escape closes the list and leaves what you typed.

- Type **[[** alone to see the items you opened last.
- Profiles are also found by their names and other names, so a nickname works.
- You can leave out accents, and type only the start of each word: *an fer* finds *Ana Ferreira*.
- If nothing matches, the list offers to make a new character, place, item or note with that name, and links to it. You stay where you are and can go on writing.

To use words you have already written, select them and press **Ctrl+K**, then choose the item. Your words stay as they are and become the link.

### Linking to a web page

Press **Ctrl+K**, type or paste the address and press Enter. With words selected, they become the link. With nothing selected, the address itself goes in. The address must start with *https://*, *http://* or *www.* For an email address, type *mailto:* first, as in *mailto:ana@example.com*.

You can also drag a link from your browser onto the text. When you paste from a web page, its web links and email links come along. Links to anything else, such as a file on your computer, become plain words.

A web link has a small icon after it.

### Following and changing a link

Click a link to see where it leads and what you can do with it:

- **Show beside** opens the item in the side panel, next to your text. In a very narrow window the button is just **Show**. For a web page, the button is **Open in browser**.
- **Change** lets you choose somewhere else for it to lead.
- **Unlink** removes the link and keeps the words.

To follow a link straight away, hold **Ctrl** and click it, or press **Ctrl+Enter** with the cursor in it. In a checklist too, Ctrl+Enter in a link follows the link and doesn't tick the box. From the keyboard, **Ctrl+K** with the cursor in a link shows the same buttons. Tab moves between them and Escape goes back to the text.

### When a link leads nowhere

A link with a dashed line under it and a broken-link icon has lost its item, which was deleted or is in the trash. Your words are still there. Restore the item from the trash and the link works again. Otherwise, click the link and choose **Change** or **Unlink**.

### The side panel

The side panel shows every place that links to the page you have open. It is called **Links here**, or **Mentioned in** for a profile. Open and close it with the button at the top right or **Ctrl+\\**. **Write** hides the button, so use the keys there.

- Click a sentence to go to that place.
- When you follow a link, the panel shows that item for you to read. **Open** opens it for editing. The arrow at the top goes back to the list.

In **Revise**, in a wide window, the panel stays beside your text, and Pulp remembers for each project whether it was open. In **Write**, or in a narrower window, it lies over the page and Escape closes it.

### Searching the project

Click the magnifying glass beside the project's name, or press **Ctrl+Shift+F**. The results take the place of the project tree. **Write** hides the magnifying glass, so use the keys there.

- Search looks in titles, names, profile details, headings and text. Capital letters and accents make no difference, and part of a word is enough.
- With several words, Pulp finds the items that contain all of them, in any order.
- Put quotation marks around words to find them exactly in that order: *"last ferry"*.
- **All**, **Documents**, **Profiles** and **Notes** narrow the results.
- Click a title to open the item, or a sentence to go to it. From the keyboard, use **↑** and **↓** to move through the results and Enter to open one.
- **Show 3 more** appears under an item with more matches than fit. The number is how many are left.
- If you have changed a paragraph since the search, choosing a result from it only opens the item. Change the words in the search box to search again.

Close search with the ✕, or with Escape while you are in it, to get the tree back. The next search starts empty.

In **Write**, and in very narrow windows, search lies over the page. It is put away when you choose a result, but keeps your words: press **Ctrl+Shift+F** again to go on from there. Only one of search and the side panel shows at a time there, so opening one puts the other away.

### Going straight to a page

Press **Ctrl+O**, type part of a title or heading and press Enter. Before you type, it lists the items you opened last. It doesn't look at other names or at the text; use search for those.

Type **>** first to find a command instead, such as *New note* or *Move to folder…*. If a command acts on the item selected in the tree, that item's name is shown beside it.

### Shortcuts

- **[[** links to an item as you write.
- **Ctrl+K** makes a link, or shows the buttons for the link the cursor is in.
- **Ctrl+Enter**, or **Ctrl** and a click, follows a link.
- **Ctrl+O** goes to a title or heading.
- **Ctrl+Shift+F** searches the project.
- **Ctrl+\\** shows or hides the side panel.

The key for **Ctrl+\\** depends on your keyboard:

- **Portuguese:** the **\\** key, left of 1. The **~** key works too.
- **Spanish:** the **ç** key.
- **French:** the **\*** key.
- **German:** the **#** key.

### If Pulp doesn't close at once

Pulp saves your latest changes before it closes. If something holds it up, it stays open and shows a message.

- **Your latest changes aren't saved yet.** Pulp couldn't save them. Wait for it to save: the message goes away when it has. To quit without them, pause for two seconds, then close again. Closing again sooner keeps Pulp open, and the two seconds start again. If Pulp can save by then, it does, and then it closes.
- **Pulp is still finishing something.** Pulp closes by itself when that is done. If you would rather not wait, pause for two seconds after the message appears, then close again. Pulp then quits, but anything not saved yet is lost.
- **Pulp couldn't change the title.** Pulp stays open and says which title. Type it again, or close again after two seconds to quit without it.

### Known limits

- If you change a file in another app, search shows the change after you close the project and open it again.
- When you change an item's title, links to it still work, but the words of those links in your text stay the same.

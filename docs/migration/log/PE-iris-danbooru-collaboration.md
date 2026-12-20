# Iris Drive routing for Danbooru collaborations

A saved Danbooru artist gallery paused on a post with two artist credits.
When the gallery label matches a credited artist, the existing destination
routing uses that artist, preserving all credits and the saved batch format.
Single-artist routing and ambiguous destinations keep their existing checks.

The regression fixture fails on the previous code and covers saved gallery
routing, mapping, retained credits, and refusal without a matching gallery.

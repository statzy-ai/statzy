---
section: Security
upgrade: false
---
The keys of the links to stop receiving a delivery or a scheduled question's answers are kept sealed with the installation's key and found by their hash, so whoever reads the database cannot stop anybody's mail. Links already sent keep working: the platform seals the keys made before when it starts, and `secret-key reseal` seals them again with a new key.

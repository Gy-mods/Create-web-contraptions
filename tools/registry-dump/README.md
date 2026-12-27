# Registry dump

Jars say which block states exist, but not which one is the default, how a block turns when it is
placed, or how the creative inventory is sorted. That is Java code. The site guesses these things
with a few rules (`src/blocks/properties.ts`), and `src/data/blocks.json` lists where Minecraft,
Create and Create Aeronautics differ from the guess.

This folder makes that file. It only has to run again when the site moves to another version of
Minecraft or Create, or to include one more addon. You need Java 21 and Gradle.

```sh
# 1. Let the real game write down its registries.
mkdir -p run/mods
cp /path/to/create-1.21.1-6.0.10.jar run/mods/
cp /path/to/create-aeronautics-bundled-1.21.1-1.3.3.jar /path/to/sable.jar run/mods/
gradle runDump            # writes registry-dump.json

# 2. Compare them with the guesses, from the root of the repository.
npm run generate:blocks -- tools/registry-dump/registry-dump.json src/data/blocks.json \
  /path/to/1.21.1.jar /path/to/create-1.21.1-6.0.10.jar \
  /path/to/create-aeronautics-bundled-1.21.1-1.3.3.jar
```

Minecraft and Create have to be the versions named in `src/assets/sources.ts`. Sable is a library that
Create Aeronautics needs to start. None of these files belong in git.

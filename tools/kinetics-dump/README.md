# Kinetics dump

How blocks turn is Java code. The site knows it from the names of the blocks
(`src/kinetics/kinds.ts`, `src/kinetics/stress.ts`), and `src/data/kinetics.json` lists where the
game says something else. This folder makes that file, and the recordings the tests compare with.

It only has to run again when the site moves to another version of Create, or to include one more
addon. You need Java 21 and Gradle.

```sh
# 1. The mods to ask, and what is needed to talk to Create: its own jar and the libraries inside it.
mkdir -p run/mods libs
cp /path/to/create-1.21.1-6.0.10.jar run/mods/
cp /path/to/create-1.21.1-6.0.10.jar libs/create.jar
unzip -oj libs/create.jar 'META-INF/jarjar/*.jar' -d libs

# 2. Let the real game write down what every block does.
gradle runRecord          # writes facts.json

# 3. Compare it with what the names say, from the root of the repository. More than one file is fine.
npm run generate:kinetics -- src/data/kinetics.json tools/kinetics-dump/facts.json
```

To compare more than single blocks, put a `machines.json` or `clicks.json` next to this file before
step 2. The comments in `KineticsDump.java` say what goes in and what comes out. This is how
`tests/fixtures/machines.json` and `tests/fixtures/clicks.json` were made: random machines and
random right clicks, and what the game did with them.

None of these files belong in git.

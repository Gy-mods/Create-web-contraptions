// SPDX-License-Identifier: GPL-3.0-or-later
package registrydump;

import com.google.gson.Gson;
import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import java.lang.reflect.Field;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashSet;
import java.util.List;
import net.minecraft.core.BlockPos;
import net.minecraft.core.Direction;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.server.MinecraftServer;
import net.minecraft.server.level.ServerLevel;
import net.minecraft.world.InteractionHand;
import net.minecraft.world.flag.FeatureFlags;
import net.minecraft.world.item.BlockItem;
import net.minecraft.world.item.CreativeModeTab;
import net.minecraft.world.item.Item;
import net.minecraft.world.item.ItemStack;
import net.minecraft.world.item.SpawnEggItem;
import net.minecraft.world.item.StandingAndWallBlockItem;
import net.minecraft.world.item.context.BlockPlaceContext;
import net.minecraft.world.level.block.Block;
import net.minecraft.world.level.block.Blocks;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.level.block.state.properties.Property;
import net.minecraft.world.phys.BlockHitResult;
import net.minecraft.world.phys.Vec3;
import net.neoforged.bus.api.IEventBus;
import net.neoforged.fml.common.Mod;
import net.neoforged.neoforge.common.NeoForge;
import net.neoforged.neoforge.common.util.FakePlayer;
import net.neoforged.neoforge.common.util.FakePlayerFactory;
import net.neoforged.neoforge.event.RegisterGameTestsEvent;
import net.neoforged.neoforge.event.server.ServerStartedEvent;

/**
 * Writes down facts about all registered blocks that jars do not contain as data: default states,
 * the state each block gets when placed, and the order of the creative inventory.
 */
@Mod("registrydump")
public class RegistryDump {
    /** One simulated click. */
    private record Click(float yaw, float pitch, Direction face, boolean upperHalf, String name) {}

    public RegistryDump(IEventBus bus) {
        bus.addListener((RegisterGameTestsEvent e) -> e.register(DumpTest.class));
        NeoForge.EVENT_BUS.addListener((ServerStartedEvent e) -> {
            int code = 0;
            try {
                dump(e.getServer());
            } catch (Throwable t) {
                t.printStackTrace();
                code = 1;
            }
            Runtime.getRuntime().halt(code);
        });
    }

    private static void dump(MinecraftServer server) throws Exception {
        JsonObject root = new JsonObject();
        List<Click> clicks = clicks();
        JsonArray names = new JsonArray();
        clicks.forEach(c -> names.add(c.name));
        root.add("cases", names);
        root.add("blocks", blocks(server.overworld(), clicks));
        root.add("items", items());
        root.add("tabs", tabs(server));
        Files.writeString(Path.of(System.getProperty("dump.out", "registry-dump.json")), new Gson().toJson(root));
    }

    /** Every look direction together with every side of a block that is visible from there. */
    private static List<Click> clicks() {
        float[] yaws = {180, 0, 90, -90};
        String[] towards = {"north", "south", "west", "east"};
        List<Click> out = new ArrayList<>();
        for (int i = 0; i < yaws.length; i++) {
            for (float pitch : new float[] {-75, -30, 30, 75}) {
                // A small turn to the side avoids ties between two directions.
                float yaw = yaws[i] + 7;
                Vec3 look = Vec3.directionFromRotation(pitch, yaw);
                for (Direction face : Direction.values()) {
                    if (look.dot(Vec3.atLowerCornerOf(face.getNormal())) > -0.2) continue;
                    for (int half = 0; half < (face.getAxis().isHorizontal() ? 2 : 1); half++) {
                        out.add(new Click(yaw, pitch, face, half == 1, towards[i] + "|" + (int) pitch + "|" + face.getName() + "|" + half));
                    }
                }
            }
        }
        return out;
    }

    private static JsonObject blocks(ServerLevel level, List<Click> clicks) {
        FakePlayer player = FakePlayerFactory.getMinecraft(level);
        BlockPos stone = new BlockPos(8, 120, 8);
        level.setBlock(stone, Blocks.STONE.defaultBlockState(), 2);

        JsonObject out = new JsonObject();
        for (Block block : BuiltInRegistries.BLOCK) {
            JsonObject b = new JsonObject();
            JsonObject props = new JsonObject();
            JsonObject defaults = new JsonObject();
            for (Property<?> p : block.defaultBlockState().getProperties()) {
                props.add(p.getName(), values(p));
                defaults.addProperty(p.getName(), value(block.defaultBlockState(), p));
            }
            b.add("props", props);
            b.add("def", defaults);

            JsonArray placed = new JsonArray();
            for (Click click : clicks) placed.add(place(block, click, stone, player));
            b.add("place", placed);
            out.add(BuiltInRegistries.BLOCK.getKey(block).toString(), b);
        }
        return out;
    }

    /** What differs from the default state after a click, `null` when the block cannot be placed. */
    private static String place(Block block, Click click, BlockPos stone, FakePlayer player) {
        try {
            Vec3 hit = Vec3.atCenterOf(stone).add(Vec3.atLowerCornerOf(click.face.getNormal()).scale(0.5));
            if (click.face.getAxis().isHorizontal()) hit = hit.add(0, click.upperHalf ? 0.3 : -0.3, 0);
            Vec3 eye = hit.subtract(Vec3.directionFromRotation(click.pitch, click.yaw).scale(3));
            player.moveTo(eye.x, eye.y - player.getEyeHeight(), eye.z, click.yaw, click.pitch);
            player.setYHeadRot(click.yaw);
            ItemStack stack = new ItemStack(block.asItem());
            player.setItemInHand(InteractionHand.MAIN_HAND, stack);
            BlockState state = block.getStateForPlacement(
                new BlockPlaceContext(player, InteractionHand.MAIN_HAND, stack, new BlockHitResult(hit, click.face, stone, false)));
            if (state == null) return "null";
            List<String> parts = new ArrayList<>();
            BlockState defaults = state.getBlock().defaultBlockState();
            for (Property<?> p : state.getProperties()) {
                if (!state.getValue(p).equals(defaults.getValue(p))) parts.add(p.getName() + "=" + value(state, p));
            }
            Collections.sort(parts);
            String other = state.getBlock() == block ? "" : BuiltInRegistries.BLOCK.getKey(state.getBlock()) + ";";
            return other + String.join(",", parts);
        } catch (Throwable t) {
            // Some blocks insist on surroundings that are not there.
            return "!" + t.getClass().getSimpleName();
        }
    }

    private static JsonObject items() throws ReflectiveOperationException {
        Field wall = StandingAndWallBlockItem.class.getDeclaredField("wallBlock");
        wall.setAccessible(true);
        JsonObject out = new JsonObject();
        for (Item item : BuiltInRegistries.ITEM) {
            JsonObject i = new JsonObject();
            if (item instanceof BlockItem b) i.addProperty("block", BuiltInRegistries.BLOCK.getKey(b.getBlock()).toString());
            if (item instanceof StandingAndWallBlockItem) i.addProperty("wall", BuiltInRegistries.BLOCK.getKey((Block) wall.get(item)).toString());
            if (item instanceof SpawnEggItem egg) {
                JsonArray colors = new JsonArray();
                colors.add(egg.getColor(0) & 0xFFFFFF);
                colors.add(egg.getColor(1) & 0xFFFFFF);
                i.add("egg", colors);
            }
            out.add(BuiltInRegistries.ITEM.getKey(item).toString(), i);
        }
        return out;
    }

    private static JsonArray tabs(MinecraftServer server) {
        var parameters = new CreativeModeTab.ItemDisplayParameters(FeatureFlags.VANILLA_SET, true, server.registryAccess());
        JsonArray out = new JsonArray();
        for (CreativeModeTab tab : BuiltInRegistries.CREATIVE_MODE_TAB) {
            tab.buildContents(parameters);
            LinkedHashSet<String> ids = new LinkedHashSet<>();
            for (ItemStack stack : tab.getDisplayItems()) ids.add(BuiltInRegistries.ITEM.getKey(stack.getItem()).toString());
            JsonArray items = new JsonArray();
            ids.forEach(items::add);
            JsonObject t = new JsonObject();
            t.addProperty("id", BuiltInRegistries.CREATIVE_MODE_TAB.getKey(tab).toString());
            t.add("items", items);
            out.add(t);
        }
        return out;
    }

    private static <T extends Comparable<T>> String value(BlockState state, Property<T> p) {
        return p.getName(state.getValue(p));
    }

    private static <T extends Comparable<T>> JsonArray values(Property<T> p) {
        JsonArray out = new JsonArray();
        for (T v : p.getPossibleValues()) out.add(p.getName(v));
        return out;
    }
}

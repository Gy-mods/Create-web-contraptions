// SPDX-License-Identifier: GPL-3.0-or-later
package kineticsdump;

import com.google.gson.Gson;
import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonNull;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import com.mojang.brigadier.StringReader;
import com.simibubi.create.api.stress.BlockStressValues;
import com.simibubi.create.content.kinetics.base.GeneratingKineticBlockEntity;
import com.simibubi.create.content.kinetics.base.IRotate;
import com.simibubi.create.content.kinetics.base.KineticBlockEntity;
import com.simibubi.create.content.kinetics.belt.BeltBlock;
import com.simibubi.create.content.kinetics.simpleRelays.ICogWheel;
import com.simibubi.create.content.kinetics.waterwheel.WaterWheelBlockEntity;
import com.simibubi.create.foundation.blockEntity.SmartBlockEntity;
import com.simibubi.create.foundation.blockEntity.behaviour.scrollValue.ScrollValueBehaviour;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import net.minecraft.commands.arguments.blocks.BlockStateParser;
import net.minecraft.core.BlockPos;
import net.minecraft.core.Direction;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.resources.ResourceLocation;
import net.minecraft.server.level.ServerLevel;
import net.minecraft.world.InteractionHand;
import net.minecraft.world.item.ItemStack;
import net.minecraft.world.item.context.UseOnContext;
import net.minecraft.world.level.GameType;
import net.minecraft.world.level.block.Block;
import net.minecraft.world.level.block.Blocks;
import net.minecraft.world.level.block.entity.BlockEntity;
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
 * Writes down how Create's blocks turn. Three things, each in a file next to this project:
 * what every block says about itself, how machines run, and what right clicks do.
 */
@Mod("kineticsdump")
public class KineticsDump {
    private static final Path DIR = Path.of(System.getProperty("record.dir"));
    /** Changes blocks without telling their neighbours. */
    private static final int QUIETLY = Block.UPDATE_CLIENTS | Block.UPDATE_KNOWN_SHAPE;

    public KineticsDump(IEventBus bus) {
        bus.addListener((RegisterGameTestsEvent e) -> e.register(NoTest.class));
        NeoForge.EVENT_BUS.addListener((ServerStartedEvent e) -> {
            int code = 0;
            try {
                ServerLevel level = e.getServer().overworld();
                write("facts.json", facts(level));
                if (Files.exists(DIR.resolve("machines.json"))) write("machines-result.json", machines(level, read("machines.json")));
                if (Files.exists(DIR.resolve("clicks.json"))) write("clicks-result.json", clicks(level, read("clicks.json")));
                System.out.println("Recorded.");
            } catch (Throwable t) {
                t.printStackTrace();
                code = 1;
            }
            System.out.flush();
            Runtime.getRuntime().halt(code);
        });
    }

    private static JsonArray read(String name) throws Exception {
        return JsonParser.parseString(Files.readString(DIR.resolve(name))).getAsJsonArray();
    }

    private static void write(String name, JsonElement json) throws Exception {
        Files.writeString(DIR.resolve(name), new Gson().newBuilder().serializeNulls().create().toJson(json));
    }

    private static <T extends Comparable<T>> String value(BlockState state, Property<T> property) {
        return property.getName(state.getValue(property));
    }

    private static String id(BlockState state) {
        return BuiltInRegistries.BLOCK.getKey(state.getBlock()).toString();
    }

    private static String properties(BlockState state) {
        List<String> list = new ArrayList<>();
        for (Property<?> p : state.getProperties()) list.add(p.getName() + "=" + value(state, p));
        Collections.sort(list);
        return String.join(",", list);
    }

    private static BlockState parse(String text) throws Exception {
        return BlockStateParser.parseForBlock(BuiltInRegistries.BLOCK.asLookup(), new StringReader(text), true).blockState();
    }

    private static void clear(ServerLevel level, List<BlockPos> positions) {
        for (BlockPos p : positions) if (!level.getBlockState(p).isAir()) level.setBlock(p, Blocks.AIR.defaultBlockState(), QUIETLY);
    }

    /** Axis, shaft sides, cogwheel and stress of every block. Blocks that do not turn are null. */
    private static JsonObject facts(ServerLevel level) {
        BlockPos pos = new BlockPos(8, 120, 8);
        JsonObject all = new JsonObject();
        for (Block block : BuiltInRegistries.BLOCK) {
            String id = id(block.defaultBlockState());
            if (!(block instanceof IRotate rotate)) {
                all.add(id, JsonNull.INSTANCE);
                continue;
            }
            JsonObject fact = new JsonObject();
            if (block instanceof ICogWheel cog) fact.addProperty("cog", cog.isLargeCog() ? "large" : cog.isSmallCog() ? "small" : "none");
            fact.addProperty("impact", BlockStressValues.getImpact(block));
            fact.addProperty("capacity", BlockStressValues.getCapacity(block));

            JsonArray entity = new JsonArray();
            level.setBlock(pos, block.defaultBlockState(), QUIETLY);
            BlockEntity be = level.getBlockEntity(pos);
            for (Class<?> c = be == null ? null : be.getClass(); c != null && c != SmartBlockEntity.class && c != BlockEntity.class; c = c.getSuperclass()) entity.add(c.getSimpleName());
            fact.add("entity", entity);

            JsonObject states = new JsonObject();
            // Belts only know whether they have a pulley once they are part of the world.
            boolean ask = id.endsWith("belt");
            for (BlockState state : block.getStateDefinition().getPossibleStates()) {
                if (ask) level.setBlock(pos, state, QUIETLY);
                StringBuilder sides = new StringBuilder();
                for (Direction d : Direction.values()) if (rotate.hasShaftTowards(level, pos, state, d)) sides.append("dunswe".charAt(d.get3DDataValue()));
                states.addProperty(properties(state), rotate.getRotationAxis(state) + ":" + sides);
            }
            fact.add("states", states);
            all.add(id, fact);
            level.setBlock(pos, Blocks.AIR.defaultBlockState(), QUIETLY);
        }
        return all;
    }

    /**
     * Builds machines and lets them run for a moment. A machine is a list of blocks
     * `[x, y, z, "create:creative_motor[facing=up]", value]`. The value is the RPM of motors and
     * speed controllers, or 1 and -1 for the flow at a water wheel. The result has, for each block,
     * its speed, 1 when overstressed, the stress and the capacity of its network, or "broken".
     */
    private static JsonArray machines(ServerLevel level, JsonArray machines) throws Exception {
        BlockPos corner = new BlockPos(24, 100, 24);
        JsonArray results = new JsonArray();
        for (JsonElement machine : machines) {
            List<BlockPos> at = new ArrayList<>();
            List<String> ids = new ArrayList<>();
            JsonArray blocks = machine.getAsJsonArray();
            for (JsonElement b : blocks) {
                JsonArray row = b.getAsJsonArray();
                BlockPos p = corner.offset(row.get(0).getAsInt(), row.get(1).getAsInt(), row.get(2).getAsInt());
                BlockState state = parse(row.get(3).getAsString());
                level.setBlock(p, state, QUIETLY);
                at.add(p);
                ids.add(id(state));
            }
            for (BlockPos p : at) if (level.getBlockState(p).getBlock() instanceof BeltBlock) BeltBlock.initBelt(level, p);
            // Settings first, then water: the machine should start with everything set.
            for (boolean water : new boolean[] {false, true}) {
                for (int i = 0; i < at.size(); i++) {
                    JsonArray row = blocks.get(i).getAsJsonArray();
                    if (row.size() < 5) continue;
                    BlockEntity be = level.getBlockEntity(at.get(i));
                    if (be instanceof WaterWheelBlockEntity wheel) {
                        if (!water) continue;
                        wheel.tick();
                        wheel.setFlowScoreAndUpdate(row.get(4).getAsInt());
                    } else if (!water && be instanceof SmartBlockEntity smart) {
                        ScrollValueBehaviour scroll = smart.getBehaviour(ScrollValueBehaviour.TYPE);
                        if (scroll != null) scroll.value = row.get(4).getAsInt();
                    }
                }
            }
            for (int tick = 0; tick < 27; tick++) {
                for (BlockPos p : at) {
                    if (tick == 3 && level.getBlockEntity(p) instanceof GeneratingKineticBlockEntity g) g.updateGeneratedRotation();
                    if (level.getBlockEntity(p) instanceof KineticBlockEntity k) k.tick();
                }
            }
            JsonArray result = new JsonArray();
            for (int i = 0; i < at.size(); i++) {
                JsonArray row = new JsonArray();
                if (!id(level.getBlockState(at.get(i))).equals(ids.get(i))) row.add("broken");
                else if (level.getBlockEntity(at.get(i)) instanceof KineticBlockEntity k) {
                    row.add(k.getTheoreticalSpeed());
                    row.add(k.isOverStressed() ? 1 : 0);
                    row.add(k.hasNetwork() ? k.getOrCreateNetwork().calculateStress() : 0);
                    row.add(k.hasNetwork() ? k.getOrCreateNetwork().calculateCapacity() : 0);
                } else row.add("still");
                result.add(row);
            }
            results.add(result);
            clear(level, at);
        }
        return results;
    }

    /**
     * Right clicks, handled exactly as the game does. A test has the `item`, the `blocks` that are
     * there, and `clicks`: `[x, y, z, side, hit x, hit y, hit z, yaw, pitch]`. The result lists all
     * blocks that changed.
     */
    private static JsonArray clicks(ServerLevel level, JsonArray tests) throws Exception {
        BlockPos middle = new BlockPos(40, 100, 40);
        List<BlockPos> area = new ArrayList<>();
        for (BlockPos p : BlockPos.betweenClosed(middle.offset(-6, -6, -6), middle.offset(6, 6, 6))) area.add(p.immutable());
        FakePlayer player = FakePlayerFactory.getMinecraft(level);
        player.setGameMode(GameType.CREATIVE);
        JsonArray results = new JsonArray();
        for (JsonElement element : tests) {
            JsonObject test = element.getAsJsonObject();
            for (JsonElement b : test.getAsJsonArray("blocks")) {
                JsonArray row = b.getAsJsonArray();
                level.setBlock(middle.offset(row.get(0).getAsInt(), row.get(1).getAsInt(), row.get(2).getAsInt()), parse(row.get(3).getAsString()), QUIETLY);
            }
            Map<BlockPos, BlockState> before = new HashMap<>();
            for (BlockPos p : area) before.put(p, level.getBlockState(p));
            ItemStack stack = new ItemStack(BuiltInRegistries.ITEM.get(ResourceLocation.parse(test.get("item").getAsString())));
            for (JsonElement c : test.getAsJsonArray("clicks")) {
                JsonArray click = c.getAsJsonArray();
                BlockPos p = middle.offset(click.get(0).getAsInt(), click.get(1).getAsInt(), click.get(2).getAsInt());
                Vec3 hit = Vec3.atLowerCornerOf(p).add(click.get(4).getAsDouble(), click.get(5).getAsDouble(), click.get(6).getAsDouble());
                float yaw = click.get(7).getAsFloat();
                float pitch = click.get(8).getAsFloat();
                Vec3 eye = hit.subtract(Vec3.directionFromRotation(pitch, yaw).scale(3));
                player.moveTo(eye.x, eye.y - player.getEyeHeight(), eye.z, yaw, pitch);
                player.setYHeadRot(yaw);
                player.yHeadRotO = yaw;
                player.setItemInHand(InteractionHand.MAIN_HAND, stack);
                player.getCooldowns().removeCooldown(stack.getItem());
                BlockHitResult ray = new BlockHitResult(hit, Direction.byName(click.get(3).getAsString()), p, false);
                UseOnContext context = new UseOnContext(player, InteractionHand.MAIN_HAND, ray);
                if (stack.onItemUseFirst(context).consumesAction()) continue;
                if (level.getBlockState(p).useItemOn(stack, level, player, InteractionHand.MAIN_HAND, ray).consumesAction()) continue;
                stack.useOn(context);
            }
            JsonArray result = new JsonArray();
            for (BlockPos p : area) {
                BlockState now = level.getBlockState(p);
                if (now == before.get(p)) continue;
                JsonArray row = new JsonArray();
                row.add(p.getX() - middle.getX());
                row.add(p.getY() - middle.getY());
                row.add(p.getZ() - middle.getZ());
                row.add(id(now) + "[" + properties(now) + "]");
                result.add(row);
            }
            results.add(result);
            clear(level, area);
        }
        return results;
    }
}

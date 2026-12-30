// SPDX-License-Identifier: GPL-3.0-or-later
package kineticsdump;

import net.minecraft.gametest.framework.GameTest;
import net.minecraft.gametest.framework.GameTestHelper;
import net.neoforged.neoforge.gametest.PrefixGameTestTemplate;

/** The test server does not start without a test. */
@PrefixGameTestTemplate(false)
public class NoTest {
    @GameTest(templateNamespace = "minecraft", template = "empty")
    public static void nothing(GameTestHelper helper) {
        helper.succeed();
    }
}

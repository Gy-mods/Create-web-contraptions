// SPDX-License-Identifier: GPL-3.0-or-later
package registrydump;

import net.minecraft.gametest.framework.GameTest;
import net.minecraft.gametest.framework.GameTestHelper;
import net.neoforged.neoforge.gametest.PrefixGameTestTemplate;

/** The test server refuses to start without a test. */
@PrefixGameTestTemplate(false)
public class DumpTest {
    @GameTest(templateNamespace = "minecraft", template = "empty")
    public static void nothing(GameTestHelper helper) {
        helper.succeed();
    }
}

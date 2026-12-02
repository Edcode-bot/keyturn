// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {Keyturn} from "../src/Keyturn.sol";

contract KeyturnTest is Test {
    function test_deploys() public {
        Keyturn k = new Keyturn();
        assertEq(k.VERSION(), "0.0.1");
    }
}

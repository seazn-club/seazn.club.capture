package com.seazn.capture.engine.core

import java.lang.reflect.Modifier
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** The proof picture's factory holds the contract's bounds (capture-sponsor-proof.v1, spec §7.2; Global Constraints). */
class ScoreLayerPictureTest {
  private fun jpeg(size: Int): ByteArray = ByteArray(size).also {
    if (size > 0) it[0] = 0xFF.toByte()
    if (size > 1) it[1] = 0xD8.toByte()
  }

  @Test
  fun `accepts FF D8 at 320x180`() {
    val picture = assertNotNull(ScoreLayerPicture.ofScoreLayer(jpeg(4_000), 320, 180))
    assertEquals(4_000, picture.jpeg.size)
    assertEquals(320, picture.width)
    assertEquals(180, picture.height)
  }

  @Test
  fun `accepts the bounds themselves`() {
    assertNotNull(ScoreLayerPicture.ofScoreLayer(jpeg(65_536), 640, 360))
  }

  @Test
  fun `refuses 65,537 bytes`() {
    assertNull(ScoreLayerPicture.ofScoreLayer(jpeg(65_537), 320, 180))
  }

  @Test
  fun `refuses 641 wide`() {
    assertNull(ScoreLayerPicture.ofScoreLayer(jpeg(4_000), 641, 180))
  }

  @Test
  fun `refuses 361 high`() {
    assertNull(ScoreLayerPicture.ofScoreLayer(jpeg(4_000), 320, 361))
  }

  @Test
  fun `refuses no width or no height`() {
    assertNull(ScoreLayerPicture.ofScoreLayer(jpeg(4_000), 0, 180))
    assertNull(ScoreLayerPicture.ofScoreLayer(jpeg(4_000), 320, 0))
  }

  @Test
  fun `refuses a PNG header`() {
    val png = byteArrayOf(0x89.toByte(), 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A)
    assertNull(ScoreLayerPicture.ofScoreLayer(png, 320, 180))
    assertNull(ScoreLayerPicture.ofScoreLayer(byteArrayOf(0xFF.toByte()), 320, 180), "half a marker")
  }

  @Test
  fun `refuses empty`() {
    assertNull(ScoreLayerPicture.ofScoreLayer(ByteArray(0), 320, 180))
  }

  @Test
  fun `the picture keeps its own copy of the bytes`() {
    val bytes = jpeg(16)
    val picture = assertNotNull(ScoreLayerPicture.ofScoreLayer(bytes, 320, 180))
    bytes[5] = 9
    assertEquals(0, picture.jpeg[5].toInt())
  }

  @Test
  fun `toString holds no byte`() {
    val bytes = byteArrayOf(0xFF.toByte(), 0xD8.toByte()) + "SECRET".toByteArray()
    val picture = assertNotNull(ScoreLayerPicture.ofScoreLayer(bytes, 320, 180))
    val printed = picture.toString()
    assertEquals("ScoreLayerPicture(8 bytes, 320x180)", printed)
    assertFalse("SECRET" in printed)
    val proof = SponsorProof("sid-1", "43:sponsor.over_end", 1L, true, 8_000, 8_000, picture)
    assertFalse("SECRET" in proof.toString(), "a proof prints its picture masked")
    assertTrue("8 bytes" in proof.toString())
  }

  /**
   * By Java reflection: core's tests carry no kotlin-reflect (`KClass.constructors` needs it). The companion calling the
   * private constructor makes Kotlin emit a synthetic accessor, which no source can call, so only the declared ones count.
   */
  @Test
  fun `the constructor is private`() {
    val declared = ScoreLayerPicture::class.java.declaredConstructors.filterNot { it.isSynthetic }
    assertTrue(declared.isNotEmpty())
    assertTrue(declared.all { Modifier.isPrivate(it.modifiers) }, declared.joinToString())
  }
}

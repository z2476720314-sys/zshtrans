//go:build windows

package capture

import (
	"bytes"
	"encoding/binary"
	"testing"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
)

func TestSelectedTextRestoresPreviousImage(t *testing.T) {
	pngFormat := testClipboardFormat(t, "PNG")
	dib := make([]byte, 44)
	binary.LittleEndian.PutUint32(dib, 40)
	binary.LittleEndian.PutUint32(dib[4:], 1)
	binary.LittleEndian.PutUint32(dib[8:], 1)
	binary.LittleEndian.PutUint16(dib[12:], 1)
	binary.LittleEndian.PutUint16(dib[14:], 32)
	copy(dib[40:], []byte{0x31, 0x62, 0x93, 0x80})
	v5 := make([]byte, 128)
	copy(v5, dib[:40])
	binary.LittleEndian.PutUint32(v5, 124)
	copy(v5[124:], dib[40:])
	for _, sample := range []struct {
		name    string
		formats []uint32
		images  map[uint32][]byte
		want    []uint32
	}{
		{"bitmap with image formats", []uint32{2, 17, 8, 9, pngFormat}, map[uint32][]byte{17: v5, 8: dib, pngFormat: []byte("registered PNG content")}, []uint32{17, pngFormat}},
		{"bitmap converted to DIBV5", []uint32{2}, map[uint32][]byte{17: v5}, []uint32{17}},
		{"bitmap converted to DIB", []uint32{2}, map[uint32][]byte{8: dib}, []uint32{8}},
		{"DIB with synthesized palette", []uint32{8, 9}, map[uint32][]byte{8: dib}, []uint32{8}},
		{"DIB alone", []uint32{8}, map[uint32][]byte{8: dib}, []uint32{8}},
		{"unavailable synthesized DIBV5", []uint32{2, 17, 8}, map[uint32][]byte{8: dib}, []uint32{8}},
		{"large image with redundant DIB", []uint32{2, 17, 8}, map[uint32][]byte{17: append(v5[:len(v5):len(v5)], make([]byte, 35<<20)...), 8: append(dib[:len(dib):len(dib)], make([]byte, 35<<20)...)}, []uint32{17}},
	} {
		t.Run(sample.name, func(t *testing.T) {
			sequence, requested := selectionClipboard(t, "Выбранный текст")
			readText := procGetClipboardData
			handles := map[uint32]uintptr{}
			for format, data := range sample.images {
				handle, err := allocateClipboardData(data)
				if err != nil {
					t.Fatal(err)
				}
				handles[format] = handle
				t.Cleanup(func() { procGlobalFree.Call(handle) })
			}
			procEnumClipboardFormats = fakeNativeCall(func(args ...uintptr) (uintptr, uintptr, error) {
				if args[0] == 0 {
					return uintptr(sample.formats[0]), 0, nil
				}
				for i, format := range sample.formats {
					if uintptr(format) == args[0] && i+1 < len(sample.formats) {
						return uintptr(sample.formats[i+1]), 0, nil
					}
				}
				return 0, 0, nil
			})
			procGetClipboardData = fakeNativeCall(func(args ...uintptr) (uintptr, uintptr, error) {
				if args[0] == cfUnicodeText && *requested {
					*sequence = 56
					return readText.Call(args...)
				}
				return handles[uint32(args[0])], 0, nil
			})
			restored := map[uint32][]byte{}
			procSetClipboardData = fakeNativeCall(func(args ...uintptr) (uintptr, uintptr, error) {
				format := uint32(args[0])
				if format == 2 || format == 9 {
					t.Fatal("restoring an object format using an HGLOBAL handle")
				}
				data, ok := sample.images[format]
				if !ok {
					t.Fatalf("unexpected restored format %d", format)
				}
				ptr, _, _ := procGlobalLock.Call(args[1])
				restored[format] = append([]byte(nil), unsafe.Slice((*byte)(unsafe.Pointer(ptr)), len(data))...)
				procGlobalUnlock.Call(args[1])
				procGlobalFree.Call(args[1])
				return args[1], 0, nil
			})
			text, err := SelectedText(90*time.Millisecond, "alt+q")
			if err != nil || text != "Выбранный текст" {
				t.Fatalf("image blocked selection: text=%q err=%v", text, err)
			}
			if len(restored) != len(sample.want) {
				t.Fatalf("restored %d formats, want %v", len(restored), sample.want)
			}
			for _, format := range sample.want {
				if !bytes.Equal(restored[format], sample.images[format]) {
					t.Fatalf("image format %d was not restored intact", format)
				}
			}
		})
	}
}

func TestSelectedTextWithLargeImageAndAlternateFormats(t *testing.T) {
	sequence, requested := selectionClipboard(t, "Selected text")
	readText := procGetClipboardData
	pngFormat := testClipboardFormat(t, "PNG")
	mimeFormat := testClipboardFormat(t, "image/bmp")
	oleFormat := testClipboardFormat(t, "DataObject")
	richFormat := testClipboardFormat(t, "ZSH TRANS test opaque data")
	oleDirectory := testClipboardFormat(t, "Ole Private Data")
	formats := []uint32{17, pngFormat, mimeFormat, oleFormat, richFormat, oleDirectory}
	image := make([]byte, 35<<20)
	binary.LittleEndian.PutUint32(image, 124)
	handles := map[uint32]uintptr{}
	for _, format := range formats[:3] {
		handle, err := allocateClipboardData(image)
		if err != nil {
			t.Fatal(err)
		}
		handles[format] = handle
		t.Cleanup(func() { procGlobalFree.Call(handle) })
	}
	metadata := []byte("original rich metadata")
	handle, err := allocateClipboardData(metadata)
	if err != nil {
		t.Fatal(err)
	}
	handles[richFormat] = handle
	t.Cleanup(func() { procGlobalFree.Call(handle) })
	procEnumClipboardFormats = fakeNativeCall(func(args ...uintptr) (uintptr, uintptr, error) {
		if args[0] == 0 {
			return uintptr(formats[0]), 0, nil
		}
		for i, format := range formats {
			if uintptr(format) == args[0] && i+1 < len(formats) {
				return uintptr(formats[i+1]), 0, nil
			}
		}
		return 0, 0, nil
	})
	procGetClipboardData = fakeNativeCall(func(args ...uintptr) (uintptr, uintptr, error) {
		if args[0] == cfUnicodeText && *requested {
			*sequence = 56
			return readText.Call(args...)
		}
		return handles[uint32(args[0])], 0, nil
	})
	restored := map[uint32]bool{}
	procSetClipboardData = fakeNativeCall(func(args ...uintptr) (uintptr, uintptr, error) {
		want := image
		if uint32(args[0]) == richFormat {
			want = metadata
		} else if args[0] != cfDIBV5 {
			t.Fatalf("restored redundant or invalid object format %d", args[0])
		}
		ptr, _, _ := procGlobalLock.Call(args[1])
		if !bytes.Equal(unsafe.Slice((*byte)(unsafe.Pointer(ptr)), len(want)), want) {
			t.Fatal("image changed")
		}
		procGlobalUnlock.Call(args[1])
		procGlobalFree.Call(args[1])
		restored[uint32(args[0])] = true
		return args[1], 0, nil
	})
	text, err := SelectedText(90*time.Millisecond, "alt+q")
	if err != nil || text != "Selected text" || len(restored) != 2 || !restored[cfDIBV5] || !restored[richFormat] {
		t.Fatalf("selection=%q restored=%v err=%v", text, restored, err)
	}
}

func testClipboardFormat(t *testing.T, name string) uint32 {
	t.Helper()
	ptr, _ := windows.UTF16PtrFromString(name)
	format, _, err := user32.NewProc("RegisterClipboardFormatW").Call(uintptr(unsafe.Pointer(ptr)))
	if format == 0 {
		t.Fatal(err)
	}
	return uint32(format)
}

func TestClipboardFormatNameIgnoresRegistrationCase(t *testing.T) {
	format := testClipboardFormat(t, "ZSH TRANS MixedCase Raster Format")
	if name := clipboardFormatName(format); name != "zsh trans mixedcase raster format" {
		t.Fatalf("clipboard format routing is case-sensitive: %q", name)
	}
}

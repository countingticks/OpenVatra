//go:build windows

package ocr

import (
	"runtime"
	"slices"
	"unicode/utf16"
	"unsafe"

	"golang.org/x/sys/windows"
)

// Extended Linguistic Services, part of every Windows. x/sys/windows has no wrapper for it.
var (
	elscore                    = windows.NewLazySystemDLL("elscore.dll")
	procMappingGetServices     = elscore.NewProc("MappingGetServices")
	procMappingFreeServices    = elscore.NewProc("MappingFreeServices")
	procMappingRecognizeText   = elscore.NewProc("MappingRecognizeText")
	procMappingFreePropertyBag = elscore.NewProc("MappingFreePropertyBag")
)

// languageDetection is ELS_GUID_LANGUAGE_DETECTION.
var languageDetection = windows.GUID{Data1: 0xCF7E00B1, Data2: 0x909B, Data3: 0x4D95,
	Data4: [8]byte{0xA8, 0xF4, 0x61, 0x1F, 0x7C, 0x37, 0x77, 0x02}}

// mappingEnumOptions mirrors MAPPING_ENUM_OPTIONS.
type mappingEnumOptions struct {
	Size              uintptr
	Category          *uint16
	InputLanguage     *uint16
	OutputLanguage    *uint16
	InputScript       *uint16
	OutputScript      *uint16
	InputContentType  *uint16
	OutputContentType *uint16
	GUID              *windows.GUID
	Flags             uint32 // OnlineService : 2, ServiceType : 2
}

// mappingPropertyBag mirrors MAPPING_PROPERTY_BAG.
type mappingPropertyBag struct {
	Size            uintptr
	ResultRanges    *mappingDataRange
	RangesCount     uint32
	ServiceData     unsafe.Pointer
	ServiceDataSize uint32
	CallerData      unsafe.Pointer
	CallerDataSize  uint32
	Context         unsafe.Pointer
}

// mappingDataRange mirrors MAPPING_DATA_RANGE.
type mappingDataRange struct {
	StartIndex         uint32
	EndIndex           uint32
	Description        *uint16
	DescriptionLength  uint32
	Data               unsafe.Pointer
	DataSize           uint32 // bytes
	ContentType        *uint16
	ActionIDs          **uint16
	ActionsCount       uint32
	ActionDisplayNames **uint16
}

// detectLanguages names the languages text may be in, as primary tags, best first; nil when Windows can't tell.
func detectLanguages(text string) []string {
	if text == "" {
		return nil
	}
	for _, p := range []*windows.LazyProc{procMappingGetServices, procMappingFreeServices, procMappingRecognizeText,
		procMappingFreePropertyBag} {
		if p.Find() != nil { // Call would panic
			return nil
		}
	}

	options := &mappingEnumOptions{GUID: &languageDetection}
	options.Size = unsafe.Sizeof(*options)
	var services unsafe.Pointer // an array of MAPPING_SERVICE_INFO, only handed back
	var count uint32
	// Each call answers an HRESULT; 0 is S_OK.
	r, _, _ := procMappingGetServices.Call(uintptr(unsafe.Pointer(options)), uintptr(unsafe.Pointer(&services)),
		uintptr(unsafe.Pointer(&count)))
	runtime.KeepAlive(options)
	if r != 0 || services == nil {
		return nil
	}
	defer procMappingFreeServices.Call(uintptr(services))
	if count == 0 {
		return nil
	}

	chars := utf16.Encode([]rune(text))
	bag := &mappingPropertyBag{}
	bag.Size = unsafe.Sizeof(*bag)
	r, _, _ = procMappingRecognizeText.Call(uintptr(services), uintptr(unsafe.Pointer(&chars[0])), uintptr(len(chars)),
		0, 0, uintptr(unsafe.Pointer(bag)))
	defer func() {
		procMappingFreePropertyBag.Call(uintptr(unsafe.Pointer(bag)))
		runtime.KeepAlive(chars) // the bag may point into the text until it is freed
		runtime.KeepAlive(bag)
	}()
	if r != 0 || bag.RangesCount == 0 || bag.ResultRanges == nil || bag.ResultRanges.Data == nil {
		return nil
	}
	first := bag.ResultRanges
	return stringList(unsafe.Slice((*uint16)(first.Data), first.DataSize/2))
}

// stringList reads zero-ended strings up to an empty one.
func stringList(chars []uint16) []string {
	var out []string
	for {
		end := slices.Index(chars, 0)
		if end < 1 {
			return out
		}
		out = append(out, windows.UTF16ToString(chars[:end]))
		chars = chars[end+1:]
	}
}

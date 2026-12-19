/**
 * The two things the visit screen takes from the phone itself: one location fix at a check-in or check-out (only
 * while the app is open, only if the person allows it, and the punch goes ahead without it), and a photo from the
 * camera or the library. Neither runs in the background.
 */
import { File } from "expo-file-system";
import * as ImagePicker from "expo-image-picker";
import * as Location from "expo-location";
import { Alert } from "react-native";

export type Fix = { lat: number; lng: number; accuracyM?: number };

const FIX_TIMEOUT_MS = 8_000;

export async function locationFix(): Promise<Fix | null> {
  try {
    const allowed = await Location.requestForegroundPermissionsAsync();
    if (allowed.status !== "granted") return null;
    const position = await Promise.race([Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }), new Promise<null>((resolve) => setTimeout(() => resolve(null), FIX_TIMEOUT_MS))]);
    if (!position) return null;
    return { lat: position.coords.latitude, lng: position.coords.longitude, ...(position.coords.accuracy ? { accuracyM: position.coords.accuracy } : {}) };
  } catch {
    return null;
  }
}

export type Picked = { uri: string; mime: string; bytes: number };

function askSource(): Promise<"camera" | "library" | null> {
  return new Promise((resolve) =>
    Alert.alert("Add a photo", undefined, [
      { text: "Take photo", onPress: () => resolve("camera") },
      { text: "Choose from library", onPress: () => resolve("library") },
      { text: "Cancel", style: "cancel", onPress: () => resolve(null) },
    ]),
  );
}

/** A photo the person took or chose, or null if they cancelled. Refusing the camera throws words for the screen. */
export async function pickPhoto(): Promise<Picked | null> {
  const source = await askSource();
  if (!source) return null;
  if (source === "camera") {
    const allowed = await ImagePicker.requestCameraPermissionsAsync();
    if (!allowed.granted) throw { data: { message: "Camera access is off for Selestial. Turn it on in Settings, or choose a photo from your library." } };
  }
  const options: ImagePicker.ImagePickerOptions = { mediaTypes: ["images"], quality: 0.6, exif: false, allowsEditing: false };
  const result = source === "camera" ? await ImagePicker.launchCameraAsync(options) : await ImagePicker.launchImageLibraryAsync(options);
  if (result.canceled || !result.assets[0]) return null;
  const asset = result.assets[0];
  const bytes = asset.fileSize ?? new File(asset.uri).size ?? 0;
  return { uri: asset.uri, mime: asset.mimeType ?? "image/jpeg", bytes };
}

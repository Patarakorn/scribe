import ExpoModulesCore
import MapKit

/// Where to look first: places near here come before the rest of the world.
struct SearchNear: Record {
  @Field var latitude: Double = 0
  @Field var longitude: Double = 0
  /// Kilometres across.
  @Field var span: Double = 40
}

public class PlaceSearchModule: Module {
  public func definition() -> ModuleDefinition {
    Name("PlaceSearch")

    /// The best few answers Apple Maps has for the words, nearest matches first.
    /// Nothing is found: an empty list. No network, or Maps refuses: also an empty list.
    /// `kind` "area" asks for addresses only, so a neighbourhood's name is not answered with a shop called after it.
    AsyncFunction("search") { (query: String, near: SearchNear?, kind: String?) async -> [[String: Any]] in
      let words = query.trimmingCharacters(in: .whitespacesAndNewlines)
      if words.isEmpty {
        return []
      }
      let request = MKLocalSearch.Request()
      request.naturalLanguageQuery = words
      request.resultTypes = kind == "area" ? [.address] : [.pointOfInterest, .address]
      if let near {
        let meters = max(1, near.span) * 1000
        request.region = MKCoordinateRegion(
          center: CLLocationCoordinate2D(latitude: near.latitude, longitude: near.longitude),
          latitudinalMeters: meters,
          longitudinalMeters: meters
        )
      }
      guard let response = try? await MKLocalSearch(request: request).start() else {
        return []
      }
      return response.mapItems.prefix(5).map { item in
        [
          "name": item.name ?? "",
          "latitude": item.placemark.coordinate.latitude,
          "longitude": item.placemark.coordinate.longitude,
          "pointOfInterest": item.pointOfInterestCategory != nil
        ]
      }
    }
  }
}
